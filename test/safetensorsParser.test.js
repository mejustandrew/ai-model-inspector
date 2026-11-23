import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { createInputSet } from '../src/modelInput.js';
import { modelParserRegistry } from '../src/modelParserRegistry.js';
import { parseSafetensors } from '../src/safetensorsParser.js';

function tensor(shape = [1], data_offsets = [0, 4], dtype = 'F32') {
  return { dtype, shape, data_offsets };
}

function model(header, payloadSize, name = 'model.safetensors') {
  const bytes = Buffer.from(typeof header === 'string' ? header : JSON.stringify(header));
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(BigInt(bytes.length));
  const reads = [];
  class TrackedFile extends File {
    slice(start, end) {
      assert.ok(end <= prefix.length + bytes.length, 'Tensor payload must remain unread');
      reads.push([start, end]);
      return super.slice(start, end);
    }

    arrayBuffer() {
      throw new Error('Read only file slices');
    }
  }
  const file = new TrackedFile([prefix, bytes, new Uint8Array(payloadSize)], name);
  return { file, reads, headerEnd: prefix.length + bytes.length };
}

function index(weight_map, metadata, name = 'model.safetensors.index.json') {
  return new File([JSON.stringify({ weight_map, metadata })], name);
}

test('renamed SafeTensors outranks extension hints and inspects only the declared bytes', async () => {
  const { file, reads, headerEnd } = model({
    __metadata__: { format: 'pt' },
    last: tensor([], [4, 8]),
    empty: tensor([0, 4], [4, 4]),
    packed: tensor([8], [0, 4], 'F4'),
  }, 8, 'renamed.onnx');
  const detected = await modelParserRegistry.detect(createInputSet([file]));
  assert.equal(detected.format, 'safetensors');
  assert.equal(detected.confidence, 'signature');
  const report = await detected.inspect();
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.capabilities, { metadata: true, tensors: true, graph: false });
  assert.deepEqual(report.metadataEntries.map(({ key, value }) => [key, value]), [['format', 'pt']]);
  assert.deepEqual(report.tensors.map(({ name, shape, dtype, offsets, byteLength }) =>
    [name, shape, dtype, offsets, byteLength]), [
    ['last', [], 'F32', [4, 8], 4],
    ['empty', [0, 4], 'F32', [4, 4], 0],
    ['packed', [8], 'F4', [0, 4], 4],
  ]);
  assert.deepEqual(reads, [[0, 4], [0, 9], [8, headerEnd]]);
});

test('unrelated JSON with a weight map is not identified as a SafeTensors index', async () => {
  const file = index({ weight: 'model.bin' }, {}, 'unrelated.json');
  assert.equal(await modelParserRegistry.detect(createInputSet([file])), null);
});

test('a case-insensitive name hint surfaces malformed SafeTensors length prefixes', async () => {
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(1n << 32n);
  const oversize = createInputSet([new File([prefix], 'bounds.SAFETENSORS')]);
  assert.equal((await modelParserRegistry.detect(oversize)).confidence, 'extension');
  await assert.rejects(modelParserRegistry.inspect(oversize), /100 MB format limit/);
  prefix.writeBigUInt64LE(20n);
  const invalidLength = createInputSet([new File([prefix, '{}'], 'bounds.SAFETENSORS')]);
  await assert.rejects(modelParserRegistry.inspect(invalidLength), /invalid header length/);
  const truncated = createInputSet([new File(['{'], 'bounds.SAFETENSORS')]);
  await assert.rejects(modelParserRegistry.inspect(truncated), /truncated length prefix/);
});

test('invalid descriptor shapes, dtypes, offsets, and payload coverage are rejected', async () => {
  const cases = [
    [{ weight: tensor([1.5]) }, 4, /invalid shape/],
    [{ weight: tensor([1], [0, 4], 'F256') }, 4, /unsupported dtype/],
    [{ weight: tensor([1], [0, 2, 4]) }, 4, /invalid data offsets/],
    [{ weight: tensor([2], [0, 8]) }, 4, /outside the payload/],
    [{ weight: tensor([1], [4, 0]) }, 4, /reverse order/],
    [{ weight: tensor([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) }, 4, /does not match/],
    [{ weight: tensor([1], [0, 1], 'F4') }, 1, /does not match/],
    [{ weight: tensor([1], [4, 8]) }, 8, /gap or overlap/],
    [{ weight: tensor(), other: tensor() }, 4, /gap or overlap/],
    [{ weight: tensor() }, 8, /full payload/],
    [{ __metadata__: { format: 1 } }, 0, /invalid __metadata__/],
    [String.raw`{"__metadata__":{"value":"a\"b","v\u0061lue":"b"}}`, 0, /duplicate key "value"/],
  ];
  for (const [header, size, expected] of cases) {
    await assert.rejects(parseSafetensors(model(header, size).file), expected);
  }
});

test('index detection claims the selected shard paths and preserves separate metadata and offsets', async () => {
  const first = model({ weight: tensor() }, 4, 'FIRST.SAFETENSORS').file;
  const second = model({
    __metadata__: { provenance: 'second' },
    bias: tensor([1], [0, 2], 'F16'),
  }, 2, 'second.safetensors').file;
  const primary = 'Repo/weights.json';
  const inputs = createInputSet([
    { path: primary, file: index({ weight: 'FIRST.SAFETENSORS', bias: 'sub/second.safetensors' }, { total_size: 6 }) },
    { path: 'Repo/FIRST.SAFETENSORS', file: first },
    { path: 'Repo/sub/second.safetensors', file: second },
    { path: 'Unrelated/second.safetensors', file: second },
  ]);
  const detected = await modelParserRegistry.detect(inputs, primary);
  assert.equal(detected.confidence, 'signature');
  assert.deepEqual(detected.group.entries.map(({ path }) => path), [
    primary, 'Repo/FIRST.SAFETENSORS', 'Repo/sub/second.safetensors',
  ]);
  const report = await detected.inspect();
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.tensors.map(({ name, path, offsets }) => [name, path, offsets]), [
    ['weight', 'Repo/FIRST.SAFETENSORS', [0, 4]],
    ['bias', 'Repo/sub/second.safetensors', [0, 2]],
  ]);
  assert.deepEqual(report.metadataEntries.map(({ key, value, path }) => [key, value, path]), [
    ['total_size', 6, primary],
    ['provenance', 'second', 'Repo/sub/second.safetensors'],
  ]);
});

test('missing, invalid, and inconsistent shards yield partial reports with verified tensors', async () => {
  const primary = index({
    weight: 'first.safetensors',
    missingTensor: 'first.safetensors',
    invalidTensor: 'invalid.safetensors',
    missingShard: 'MISSING.safetensors',
  }, {}, 'model.SAFETENSORS.INDEX.JSON');
  const first = model({ weight: tensor(), unindexed: tensor([1], [4, 8]) }, 8, 'first.safetensors').file;
  const invalid = new File(['invalid'], 'invalid.safetensors');
  const differentCase = model({ missingShard: tensor() }, 4, 'missing.safetensors').file;
  const report = await modelParserRegistry.inspect(createInputSet([primary, first, invalid, differentCase]), primary.name);
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.tensors.map(({ name }) => name), ['weight']);
  assert.deepEqual(report.warnings.map(({ code, path }) => [code, path]), [
    ['safetensors.inconsistent_shard', first.name],
    ['safetensors.invalid_shard', invalid.name],
    ['safetensors.missing_shard', 'MISSING.safetensors'],
  ]);
  assert.match(report.warnings[0].message, /missingTensor.*unindexed/);
});

test('a named index resolves selected shards even when their filenames were renamed', async () => {
  const primary = index({ weight: 'chunk.bin' }, {}, 'model.SAFETENSORS.INDEX.JSON');
  const shard = model({ weight: tensor() }, 4, 'chunk.bin').file;
  const detected = await modelParserRegistry.detect(createInputSet([primary, shard]), primary.name);
  assert.deepEqual(detected.group.entries.map(({ path }) => path), [primary.name, shard.name]);
  assert.equal((await detected.inspect()).status, 'complete');
});

test('rejects invalid shard references and reports inconsistent aggregate size', async () => {
  for (const path of ['../shard.safetensors', 'a\\..\\shard.safetensors', '/shard.safetensors',
    'C:\\shard.safetensors', 'https://host/shard.safetensors', 'model.safetensors.index.json']) {
    const set = createInputSet([index({ weight: path })]);
    await assert.rejects(modelParserRegistry.inspect(set), /invalid relative shard path/);
  }

  const primary = index({ weight: 'model.safetensors' }, { total_size: 8 });
  const file = model({ weight: tensor() }, 4).file;
  const report = await modelParserRegistry.inspect(createInputSet([primary, file]), primary.name);
  assert.equal(report.status, 'partial');
  assert.equal(report.warnings[0].code, 'safetensors.total_size_mismatch');
});

test('MLX config, index and marked shard recognize the same local repository', async () => {
  const configPath = 'Repo/config.json';
  const indexPath = 'Repo/model.safetensors.index.json';
  const firstPath = 'Repo/model-00001-of-00002.safetensors';
  const secondPath = 'Repo/sub/chunk.bin';
  const config = { model_type: 'llama', quantization: { bits: 4, group_size: 64 }, model_file: 'custom.py' };
  const first = model({ __metadata__: { format: 'mlx' }, weight: tensor() }, 4).file;
  const second = model({ __metadata__: { format: 'mlx' }, bias: tensor() }, 4).file;
  const set = createInputSet([
    { path: configPath, file: new File([JSON.stringify(config)], 'config.json') },
    { path: indexPath, file: index({ weight: firstPath.slice(5), bias: 'sub/chunk.bin' }, { total_size: 8 }) },
    { path: firstPath, file: first },
    { path: secondPath, file: second },
    { path: 'Repo/custom.py', file: new File(['raise RuntimeError()'], 'custom.py') },
    { path: 'Other/model.safetensors', file: first },
  ]);
  for (const primary of [configPath, indexPath, firstPath]) {
    const detected = await modelParserRegistry.detect(set, primary);
    assert.equal(detected.format, 'mlx');
    assert.equal(detected.confidence, 'signature');
    assert.deepEqual(new Set(detected.group.entries.map(({ path }) => path)),
      new Set([configPath, indexPath, firstPath, secondPath]));
    const report = await detected.inspect();
    assert.equal(report.format, 'mlx');
    assert.equal(report.status, 'complete');
    assert.deepEqual(report.config, config);
    assert.deepEqual(report.tensors.map(({ name, path }) => [name, path]), [
      ['weight', firstPath], ['bias', secondPath],
    ]);
    assert.deepEqual(report.metadataEntries.find(({ key }) => key === 'quantization'), {
      key: 'quantization', value: config.quantization, valueTypeName: 'object', path: configPath,
    });
  }
});

test('MLX model-shaped config alone is uncertain and generic folder configs do not compete', async () => {
  const config = new File(['{"model_type":"llama","quantization":{"bits":4}}'], 'config.json');
  const detected = await modelParserRegistry.detect(createInputSet([config]));
  assert.equal(detected.confidence, 'extension');
  const report = await detected.inspect();
  assert.equal(report.format, 'mlx');
  assert.equal(report.status, 'partial');
  assert.equal(report.capabilities.tensors, false);
  assert.equal(report.warnings[0].code, 'mlx.unconfirmed');

  for (const metadata of [{ format: 'pt' }, {}]) {
    const { file } = model({ __metadata__: metadata, weight: tensor() }, 4);
    const modelIndex = index({ weight: file.name }, { format: 'mlx', total_size: 4 });
    const inputs = createInputSet([config, modelIndex, file]);
    assert.equal(await modelParserRegistry.detect(inputs, config.name), null);
    assert.equal((await modelParserRegistry.inspect(inputs, file.name)).format, 'safetensors');
    assert.equal((await modelParserRegistry.inspect(inputs, modelIndex.name)).format, 'safetensors');
  }
  const modelIndex = index({ weight: 'model.safetensors' }, { format: 'mlx', total_size: 4 });
  const withoutShards = createInputSet([config, modelIndex]);
  assert.equal(await modelParserRegistry.detect(withoutShards, config.name), null);
  const incomplete = await modelParserRegistry.inspect(withoutShards, modelIndex.name);
  assert.equal(incomplete.format, 'safetensors');
  assert.equal(incomplete.status, 'partial');
  assert.equal(incomplete.warnings[0].code, 'safetensors.missing_shard');

  assert.equal(await modelParserRegistry.detect(createInputSet([new File(['{}'], 'config.json')])), null);
});

test('MLX keeps verified tensors when selected repository files are missing or invalid', async () => {
  const file = model({ __metadata__: { format: 'mlx' }, weight: tensor() }, 4, 'model-00001-of-00002.safetensors').file;
  const missing = 'model-00002-of-00002.safetensors';
  const modelIndex = index({ weight: file.name, missing });
  const config = new File(['{"model_type":"llama","model_type":"other"}'], 'config.json');

  const withoutIndex = await modelParserRegistry.inspect(createInputSet([file, config]), config.name);
  assert.deepEqual(withoutIndex.warnings.map(({ code }) => code), ['mlx.missing_index', 'mlx.invalid_config']);
  assert.equal(withoutIndex.status, 'partial');
  assert.equal(withoutIndex.tensors[0].name, 'weight');

  const withoutConfig = await modelParserRegistry.inspect(createInputSet([modelIndex, file]), modelIndex.name);
  assert.deepEqual(withoutConfig.warnings.map(({ code, path }) => [code, path]), [
    ['safetensors.missing_shard', missing], ['mlx.missing_config', config.name],
  ]);
  assert.equal(withoutConfig.status, 'partial');
  assert.equal(withoutConfig.tensors[0].name, 'weight');

  const invalidIndex = new File(['malformed'], modelIndex.name);
  const fallback = await modelParserRegistry.inspect(createInputSet([invalidIndex, file]), invalidIndex.name);
  assert.equal(fallback.format, 'mlx');
  assert.equal(fallback.status, 'partial');
  assert.equal(fallback.tensors[0].name, 'weight');
  assert.equal(fallback.warnings[0].code, 'mlx.invalid_index');
});

test('MLX confirms a standalone model and qualifies an unlinked marked SafeTensors file', async () => {
  const config = new File(['{"model_type":"llama"}'], 'config.json');
  const header = { __metadata__: { format: 'mlx' }, weight: tensor() };
  const standalone = model(header, 4).file;
  const renamed = model(header, 4, 'renamed.onnx').file;
  const report = await modelParserRegistry.inspect(createInputSet([config, standalone]), config.name);
  assert.equal(report.status, 'complete');

  const unlinked = await modelParserRegistry.inspect(createInputSet([renamed]));
  assert.equal(unlinked.format, 'mlx');
  assert.equal(unlinked.status, 'partial');
  assert.equal(unlinked.warnings[0].code, 'mlx.unlinked_weights');
  assert.equal(unlinked.tensors[0].name, 'weight');
});

test('MLX warns when an indexed shard has conflicting format metadata', async () => {
  const config = new File(['{"model_type":"llama"}'], 'config.json');
  const first = model({ __metadata__: { format: 'mlx' }, weight: tensor() }, 4, 'first.safetensors').file;
  const second = model({ __metadata__: { format: 'pt' }, bias: tensor() }, 4, 'second.safetensors').file;
  const modelIndex = index({ weight: first.name, bias: second.name });
  const report = await modelParserRegistry.inspect(createInputSet([config, modelIndex, first, second]), modelIndex.name);
  assert.equal(report.format, 'mlx');
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.tensors.map(({ name }) => name), ['weight', 'bias']);
  assert.deepEqual(report.warnings.map(({ code, path }) => [code, path]), [
    ['mlx.conflicting_weight_format', second.name],
  ]);
});
