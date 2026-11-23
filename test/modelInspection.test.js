import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { parseGguf } from '../src/ggufParser.js';
import { createInputGroup, createInputSet } from '../src/modelInput.js';
import { createParserRegistry, modelParserRegistry } from '../src/modelParserRegistry.js';
import { createModelReport } from '../src/modelReport.js';
import { parseOnnx } from '../src/onnxParser.js';

function ggufModel() {
  const bytes = Buffer.alloc(100);
  bytes.write('GGUF');
  bytes.writeUInt32LE(3, 4);
  bytes.writeBigUInt64LE(1n, 8); // Tensor count
  bytes.writeBigUInt64LE(1n, 16); // Metadata count
  bytes.writeBigUInt64LE(12n, 24);
  bytes.write('general.name', 32);
  bytes.writeUInt32LE(8, 44); // Metadata type: string
  bytes.writeBigUInt64LE(4n, 48);
  bytes.write('Demo', 56);
  bytes.writeBigUInt64LE(1n, 60);
  bytes.write('w', 68);
  bytes.writeUInt32LE(1, 69); // Dimension count
  bytes.writeBigUInt64LE(1n, 73);
  bytes.writeFloatLE(1, 96); // Tensor data, padded to 32-byte alignment
  return bytes;
}

test('input sets preserve directory and supplied paths and group exact siblings', () => {
  const model = new File([], 'model.xml');
  Object.defineProperty(model, 'webkitRelativePath', { value: 'Root/model.xml' });
  const weights = new File([], 'model.bin');
  const set = createInputSet([
    model,
    { path: 'Root\\model.bin', file: weights },
    { path: 'Elsewhere/model.bin', file: weights },
  ]);

  assert.deepEqual(set.entries.map(({ path }) => path), [
    'Root/model.xml', 'Root/model.bin', 'Elsewhere/model.bin',
  ]);
  assert.equal(set.get('Root/model.xml').file, model);
  assert.equal(set.get('root/model.xml'), undefined);
  const group = createInputGroup(set, 'Root/model.xml', ['Root/model.bin']);
  assert.equal(group.primary.path, 'Root/model.xml');
  assert.deepEqual(group.entries.map(({ path }) => path), ['Root/model.xml', 'Root/model.bin']);
  assert.throws(() => createInputGroup(set), /primary path/);
  assert.throws(() => createInputGroup(createInputSet([])), /primary path/);
  assert.throws(() => createInputGroup(set, 'Root/model.xml', ['Root/other.bin']), /not selected/);
});

test('input sets reject duplicate and traversal paths', () => {
  const file = new File([], 'model.onnx');
  assert.throws(() => createInputSet([file, file]), /Duplicate model input path/);
  assert.throws(() => createInputSet([
    { path: 'Root/model.onnx', file },
    { path: 'Root\\model.onnx', file },
  ]), /Duplicate model input path/);
  for (const path of ['Root/../model.onnx', '/model.onnx', 'C:\\Root\\model.onnx']) {
    assert.throws(() => createInputSet([{ path, file }]), /Invalid relative model input path/);
  }
});

test('GGUF uses a four-byte probe, wins over extension fallback, and preserves legacy data', async () => {
  const reads = [];
  class TrackedFile extends File {
    slice(start, end) {
      reads.push([start, end]);
      return super.slice(start, end);
    }

    arrayBuffer() {
      throw new Error('The GGUF adapter must read file slices.');
    }
  }
  const file = new TrackedFile([ggufModel()], 'renamed.onnx');
  const detection = await modelParserRegistry.detect(createInputSet([file]));
  assert.deepEqual(reads, [[0, 4]]);
  assert.equal(detection.format, 'gguf');
  assert.equal(detection.confidence, 'signature');

  const report = await detection.inspect();
  const legacy = await parseGguf(file);
  for (const [key, value] of Object.entries(legacy)) {
    assert.deepEqual(report[key], value);
  }
  assert.equal(report.metadata['general.name'], 'Demo');
  assert.equal(report.tensors[0].name, 'w');
  assert.deepEqual(report.capabilities, { metadata: true, tensors: true, graph: false, memory: true });
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.warnings, []);
});

test('ONNX uses case-insensitive extension fallback and retains graph and trace', async () => {
  // ModelProto with ir_version=8 and a GraphProto named "g".
  const file = new File([Uint8Array.of(0x08, 8, 0x3a, 3, 0x12, 1, 0x67)], 'graph.ONNX');
  const set = createInputSet([file]);
  assert.equal((await modelParserRegistry.detect(set)).confidence, 'extension');
  const report = await modelParserRegistry.inspect(set);
  const legacy = await parseOnnx(file);
  for (const [key, value] of Object.entries(legacy)) {
    assert.deepEqual(report[key], value);
  }
  assert.equal(report.format, 'onnx');
  assert.equal(report.graph.name, 'g');
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.capabilities, {
    metadata: true, tensors: false, graph: true, memory: true, trace: true,
  });
});

test('ONNX reports sparse initializers as a partial inspection', async () => {
  // The graph contains a sparse initializer record ignored by the legacy parser.
  const file = new File([Uint8Array.of(0x08, 8, 0x3a, 2, 0x7a, 0)], 'sparse.onnx');
  const report = await modelParserRegistry.inspect(createInputSet([file]));
  assert.equal(report.status, 'partial');
  assert.equal(report.graph.nodes.length, 0);
  assert.deepEqual(report.warnings.map(({ code, path }) => ({ code, path })), [
    { code: 'onnx.sparse_initializers', path: 'sparse.onnx' },
  ]);
});

test('registry distinguishes unknown formats and detected parser failures', async () => {
  const set = createInputSet([new File(['unknown'], 'model.bin')]);
  assert.equal(await modelParserRegistry.detect(set), null);
  await assert.rejects(modelParserRegistry.inspect(set), /Unsupported model file format/);

  const truncated = createInputSet([new File(['GGUF'], 'truncated.onnx')]);
  await assert.rejects(modelParserRegistry.inspect(truncated), /Unexpected end of file/);
});

test('probes can claim selected companions and equally strong conflicts are reported', async () => {
  const xml = new File([], 'model.xml');
  const bin = new File([], 'model.bin');
  const set = createInputSet([
    { path: 'Root/model.xml', file: xml },
    { path: 'Root/model.bin', file: bin },
  ]);
  const primaryPath = 'Root/model.xml';
  const parser = {
    format: 'example',
    probe(primary, inputSet) {
      const companionPath = primary.path.replace(/\.xml$/, '.bin');
      if (companionPath !== primary.path && inputSet.get(companionPath)) {
        return { confidence: 'signature', companionPaths: [companionPath] };
      }
      return null;
    },
    parse(group, inputSet) {
      assert.equal(group.primary, inputSet.get(primaryPath));
      assert.equal(group.entries[1].file, bin);
      return createModelReport('example', {});
    },
  };

  const registry = createParserRegistry([parser]);
  const detection = await registry.detect(set, primaryPath);
  assert.deepEqual(detection.group.entries.map(({ path }) => path), [primaryPath, 'Root/model.bin']);
  const report = await detection.inspect();
  assert.deepEqual(report.metadataEntries, []);
  assert.deepEqual(report.capabilities, { metadata: false, tensors: false, graph: false });
  assert.equal('tensors' in report, false);
  assert.equal('graph' in report, false);

  const collision = createParserRegistry([parser, { ...parser, format: 'other' }]);
  await assert.rejects(collision.detect(set, primaryPath), /Ambiguous model format/);
});
