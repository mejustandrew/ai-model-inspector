import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { parseGguf } from '../src/ggufParser.js';
import { createInputGroup, createInputSet } from '../src/modelInput.js';
import { createParserRegistry, modelParserRegistry } from '../src/modelParserRegistry.js';
import { createModelReport } from '../src/modelReport.js';
import { readDroppedFiles, resolveModelSelection } from '../src/modelSelection.js';
import { parseOnnx } from '../src/onnxParser.js';

function ggufUint32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
}

function ggufUint64(value) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
}

function ggufString(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([ggufUint64(bytes.length), bytes]);
}

function ggufModel(metadata = { 'general.name': 'Demo' }, tensorName = 'w', offset = 0) {
  const entries = Object.entries(metadata).map(([key, value]) => Buffer.concat([
    ggufString(key),
    ...(typeof value === 'string' ? [ggufUint32(8), ggufString(value)] : [ggufUint32(4), ggufUint32(value)]),
  ]));
  const header = Buffer.concat([
    Buffer.from('GGUF'), ggufUint32(3), ggufUint64(1), ggufUint64(entries.length), ...entries,
    ggufString(tensorName), ggufUint32(1), ggufUint64(1), ggufUint32(0), ggufUint64(offset),
  ]);
  const padding = (32 - header.length % 32) % 32;
  return Buffer.concat([header, Buffer.alloc(padding + 4)]);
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

function selectionFile(path, content = '') {
  return { path, file: new File([content], path.split('/').at(-1)) };
}

const languageModelMetadata = {
  'general.architecture': 'gemma4',
  'general.type': 'model',
  'gemma4.embedding_length': 2560,
};

const projectorMetadata = {
  'general.architecture': 'clip',
  'general.type': 'mmproj',
  'clip.vision.projection_dim': 2560,
  'clip.audio.projection_dim': 2560,
};

test('selection pairs a matching GGUF projector with its language model regardless of input order', async () => {
  const model = selectionFile('repo/Demo-Q4_K_M.gguf', ggufModel(languageModelMetadata));
  const projector = selectionFile('repo/Demo-mmproj-BF16.gguf', ggufModel(projectorMetadata, 'v.weight'));
  const [candidate, ...others] = await resolveModelSelection([projector, model]);
  assert.deepEqual(others, []);
  assert.equal(candidate.ggufRole, 'model');
  assert.deepEqual(candidate.group.entries.map(({ path }) => path), [model.path, projector.path]);
  const report = await candidate.inspect();
  assert.equal(report.status, 'complete');
  assert.equal(report.capabilities.memory, true);
  assert.deepEqual(report.tensors.map(({ name }) => name), ['w']);
  assert.equal(report.projector.path, projector.path);
  assert.equal(report.projector.report.format, 'gguf');
  assert.equal(report.projector.report.ggufRole, 'projector');
  assert.equal(report.projector.report.capabilities.memory, false);
  assert.deepEqual(report.projector.report.tensors.map(({ name }) => name), ['v.weight']);
});

test('selection leaves ambiguous GGUFs separate until the user chooses the pair', async () => {
  const model = selectionFile('repo/Demo-Q4_K_M.gguf', ggufModel(languageModelMetadata));
  const otherModel = selectionFile('repo/Demo-Q8_0.gguf', ggufModel(languageModelMetadata));
  const projector = selectionFile('repo/mmproj-Demo-F16.gguf', ggufModel(projectorMetadata));
  const files = [model, otherModel, projector];
  assert.deepEqual((await resolveModelSelection(files)).map(({ ggufRole }) => ggufRole), [
    'model', 'model', 'projector',
  ]);
  const [candidate, ...others] = await resolveModelSelection(files, {
    ggufPair: { modelPath: otherModel.path, projectorPath: projector.path },
  });
  assert.deepEqual(others, []);
  assert.deepEqual(candidate.group.entries.map(({ path }) => path), [otherModel.path, projector.path]);
});

test('selection requires projector metadata and rejects incompatible output dimensions', async () => {
  const model = selectionFile('repo/Demo-Q4_K_M.gguf', ggufModel(languageModelMetadata));
  const wrongDimensions = { ...projectorMetadata, 'clip.audio.projection_dim': 2048 };
  const projector = selectionFile('repo/mmproj-Demo-F16.gguf', ggufModel(wrongDimensions));
  assert.equal((await resolveModelSelection([model, projector])).length, 2);
  await assert.rejects(resolveModelSelection([model, projector], {
    ggufPair: { modelPath: model.path, projectorPath: projector.path },
  }), /dimensions do not match/);
  const ordinaryModel = selectionFile(projector.path, ggufModel(languageModelMetadata));
  assert.equal((await resolveModelSelection([model, ordinaryModel])).length, 2);
});

test('GGUF reports retain inspectable tensor descriptors when an offset is outside the file', async () => {
  const model = selectionFile('Demo-Q4_K_M.gguf', ggufModel(languageModelMetadata, 'w', 4));
  const [candidate] = await resolveModelSelection([model]);
  const report = await candidate.inspect();
  assert.equal(report.status, 'partial');
  assert.equal(report.tensors.length, 1);
  assert.equal(report.warnings[0].code, 'gguf.tensor_offsets_out_of_bounds');
  assert.equal(report.warnings[0].path, model.path);
});

function modelShard(path, format, tensorName = 'weight') {
  const header = Buffer.from(JSON.stringify({
    __metadata__: { format },
    [tensorName]: { dtype: 'F32', shape: [1], data_offsets: [0, 4] },
  }));
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(BigInt(header.length));
  return selectionFile(path, Buffer.concat([prefix, header, Buffer.alloc(4)]));
}

test('selection inspects indexes before selected shards and uses exact relative paths', async () => {
  const shard = modelShard('Repo/weights/part.safetensors', 'pt');
  const unrelated = selectionFile('repo/weights/part.safetensors');
  const index = selectionFile('Repo/model.safetensors.index.json', JSON.stringify({
    weight_map: { weight: 'weights/part.safetensors', missing: 'weights/next.safetensors' },
  }));
  const probes = [];
  const registry = {
    detect(inputSet, path) {
      probes.push(path);
      return modelParserRegistry.detect(inputSet, path);
    },
  };
  const candidates = await resolveModelSelection([shard, unrelated, index], { registry });
  assert.deepEqual(probes, [index.path, unrelated.path]);
  assert.deepEqual(candidates.map(({ group }) => group.entries.map(({ path }) => path)), [
    [index.path, shard.path], [unrelated.path],
  ]);
  const report = await candidates[0].inspect();
  assert.equal(report.status, 'partial');
  assert.ok(report.warnings.some(({ path }) => path === 'Repo/weights/next.safetensors'));
});

test('selection resolves dozens of indexed SafeTensors shards as one model', async () => {
  const shardNames = Array.from({ length: 32 }, (_, index) => `weights/part-${index}.safetensors`);
  const tensorNames = shardNames.map((_, index) => `weights.${index}`);
  const shards = shardNames.map((name, index) => modelShard(`repo/${name}`, 'pt', tensorNames[index]));
  const index = selectionFile('repo/model.safetensors.index.json', JSON.stringify({
    weight_map: Object.fromEntries(tensorNames.map((name, index) => [name, shardNames[index]])),
  }));
  const [candidate, ...others] = await resolveModelSelection([...shards, index]);
  assert.deepEqual(others, []);
  assert.equal(candidate.group.entries.length, 33);
  const report = await candidate.inspect();
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.tensors.map(({ name }) => name), tensorNames);
});

test('selection coalesces MLX config and index detections into one model', async () => {
  const shard = modelShard('repo/model-00001-of-00001.safetensors', 'mlx');
  const index = selectionFile('repo/model.safetensors.index.json', JSON.stringify({
    weight_map: { weight: 'model-00001-of-00001.safetensors' },
  }));
  const config = selectionFile('repo/config.json', '{"model_type":"llama"}');
  const notes = selectionFile('repo/README.md', '# Example');
  const [candidate, ...others] = await resolveModelSelection([shard, index, notes, config]);
  assert.deepEqual(others, []);
  assert.equal(candidate.format, 'mlx');
  assert.deepEqual(candidate.group.entries.map(({ path }) => path), [config.path, index.path, shard.path]);
  assert.equal((await candidate.inspect()).status, 'complete');
});

test('selection rejects different indexes that claim the same shard', async () => {
  const shard = modelShard('repo/weight.safetensors', 'pt');
  const json = JSON.stringify({ weight_map: { weight: 'weight.safetensors' } });
  await assert.rejects(resolveModelSelection([
    shard,
    selectionFile('repo/a.safetensors.index.json', json),
    selectionFile('repo/b.safetensors.index.json', json),
  ]), /Ambiguous model selection.*a\.safetensors\.index\.json.*b\.safetensors\.index\.json.*weight\.safetensors/);
});

test('selection preserves independent models in selection order and ignores unrelated files', async () => {
  const onnx = selectionFile('folder/model.onnx');
  const gguf = selectionFile('renamed.bin', ggufModel());
  const [first, second] = await resolveModelSelection([gguf, selectionFile('README.txt', 'notes'), onnx]);
  assert.deepEqual([first, second].map(({ format, group }) => [format, group.primary.path]), [
    ['gguf', gguf.path], ['onnx', onnx.path],
  ]);
});

test('drop collection reads nested file entries and all directory batches, and falls back to files', async () => {
  const file = new File(['data'], 'model.dat');
  const loose = new File(['notes'], 'README.txt');
  const child = { name: file.name, isFile: true, file(callback) { callback(file); } };
  const subfolder = {
    name: 'weights',
    isDirectory: true,
    createReader() {
      const batches = [[child], []];
      return { readEntries: (callback) => callback(batches.shift()) };
    },
  };
  const folder = {
    name: 'repo',
    isDirectory: true,
    createReader() {
      const batches = [[child], [subfolder], []];
      return { readEntries: (callback) => callback(batches.shift()) };
    },
  };
  const [first, nested, last] = await readDroppedFiles({ items: [
    { kind: 'file', webkitGetAsEntry: () => folder },
    { kind: 'string' },
    { kind: 'file', getAsFile: () => loose },
  ] });
  assert.deepEqual([first, nested, last], [
    { file, path: 'repo/model.dat' }, { file, path: 'repo/weights/model.dat' }, loose,
  ]);
  assert.deepEqual(await readDroppedFiles({ files: [file] }), [file]);
});
