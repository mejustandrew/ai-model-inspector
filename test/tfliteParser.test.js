import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { createInputSet } from '../src/modelInput.js';
import { modelParserRegistry } from '../src/modelParserRegistry.js';

// Schema-v3 test graph serialized with the reference FlatBuffers builder.
// The final 64 KiB of zero-filled constant tensor data is appended separately.
const graphBytes = Buffer.from([
  'CAAAAFRGTDO6////tAEAAJgBAAAMAAAAXAEAAAMAAAACAAAAOAAAABQAAAAAAA4ACAAAAAAA',
  'AAAAAAQADgAAAAQAAAAFAAAAb3RoZXIADgAYABQAEAAMAAgABAAOAAAAFAAAABwAAABoAAAA',
  'bAAAAHAAAAAEAAAAbWFpbgAAAAACAAAAMAAAABAAAAAAAAoAEgAMAAgABAAKAAAANAAAADgA',
  'AAABAAAAAAAKAAwAAAAIAAQACgAAABgAAAAEAAAAAwAAAAAAAAABAAAA/////wEAAAACAAAA',
  'AQAAAAAAAAADAAAAWAAAADAAAAAcAAAAAAAWAAYAAAAAAAAAAAAAAAAAAAAAAAUAFgAAAAAB',
  'CgAOAAgAAAAEAAoAAAABAAAAQAAAAAAAFgAYABQAEwAAAAwAAAAAAAAACAAHABYAAAAAAAAB',
  'EAAAACQAAAAAAAAJEAAAAAIAAAD/////AwAAAAIAAAABAAAAAwAAAAMAAAB4zrEAAgAAACgA',
  'AAAQAAAADAAOAA0AAAAIAAQADAAAAIIAAAACAAAAAH8GAAgABwAGAAAAAAAAAxEAAABJbnNw',
  'ZWN0aW9uIHNhbXBsZQAAAAIAAAAMAAAAFAAAAAQABgAEAAAAAAAGAAgABAAGAAAABAAAAAAA',
  'AQA=',
].join(''), 'base64');
const weights = Buffer.alloc(64 * 1024);

function inspect(bytes, name = 'graph.tflite') {
  return modelParserRegistry.inspect(createInputSet([new File([bytes, weights], name)]));
}

function fieldSlot(bytes, table, index) {
  const vtable = table - bytes.readInt32LE(table);
  return vtable + 4 + 2 * index;
}

function field(bytes, table, index) {
  return table + bytes.readUInt16LE(fieldSlot(bytes, table, index));
}

function follow(bytes, offset) {
  return offset + bytes.readUInt32LE(offset);
}

test('TFLite detects renamed files and inspects graph structure through slices', async () => {
  const reads = [];
  class TrackedFile extends File {
    slice(start, end) {
      reads.push([start, end]);
      return super.slice(start, end);
    }

    arrayBuffer() {
      throw new Error('TFLite must inspect file slices.');
    }
  }

  const file = new TrackedFile([graphBytes, weights], 'renamed.ONNX');
  const selection = createInputSet([file]);
  const detected = await modelParserRegistry.detect(selection);
  assert.equal(detected.confidence, 'signature');
  assert.equal(detected.format, 'tflite');
  const report = await detected.inspect();

  assert.equal(report.status, 'complete');
  assert.deepEqual(report.metadataEntries, [
    { key: 'tflite.version', value: 3, path: 'renamed.ONNX' },
    { key: 'tflite.description', value: 'Inspection sample', path: 'renamed.ONNX' },
  ]);
  assert.deepEqual(report.capabilities, { metadata: true, tensors: true, graph: true });
  assert.deepEqual(report.graph.operatorCodes, [
    { index: 0, code: 3, builtin: 'CONV_2D', customCode: null, version: 1 },
    { index: 1, code: 130, builtin: 'BROADCAST_TO', customCode: null, version: 2 },
  ]);
  assert.equal(report.graph.bufferCount, 2);
  const [main, other] = report.graph.subgraphs;
  assert.equal(main.name, 'main');
  assert.deepEqual(main.inputs, [0]);
  assert.deepEqual(main.outputs, [2]);
  assert.deepEqual(main.operators, [
    { index: 0, opcodeIndex: 0, inputs: [0, 1, -1], outputs: [2] },
    { index: 1, opcodeIndex: 1, inputs: [0], outputs: [2] },
  ]);
  assert.deepEqual(other, { index: 1, name: 'other', inputs: [], outputs: [], tensors: [], operators: [] });
  const [input, constant, output] = report.tensors;
  assert.deepEqual(report.tensors, main.tensors);
  assert.equal(input.name, 'xα');
  assert.equal(input.dtype, 'INT8');
  assert.deepEqual(input.shape, [1, 3]);
  assert.deepEqual(input.shapeSignature, [-1, 3]);
  assert.equal(constant.bufferIndex, 1);
  assert.deepEqual(output.shape, []);
  assert.ok(output.hasRank);
  assert.ok(reads.every(([, end]) => end <= 16 * 1024), 'Skip the pages containing only weights');
});

test('TFLite preserves an unknown operator code in a partial report', async () => {
  const bytes = Buffer.from(graphBytes);
  const root = follow(bytes, 0);
  const codes = follow(bytes, field(bytes, root, 1));
  const extended = follow(bytes, codes + 8);
  bytes.writeInt32LE(900, field(bytes, extended, 3));
  const report = await inspect(bytes);
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.warnings.map(({ code }) => code), ['tflite.unknown_operator_code']);
  assert.deepEqual(report.graph.operatorCodes[1], {
    index: 1, code: 900, builtin: null, customCode: null, version: 2,
  });
});

test('TFLite reports unsupported schema versions and requires the identifier', async () => {
  const bytes = Buffer.from(graphBytes);
  bytes.writeUInt32LE(4, field(bytes, follow(bytes, 0), 0));
  const report = await inspect(bytes);
  assert.equal(report.status, 'unsupported');
  assert.deepEqual(report.warnings.map(({ code }) => code), ['tflite.unsupported_version']);
  assert.equal(report.metadataEntries[0].value, 4);
  assert.equal(report.capabilities.graph, false);

  bytes.write('TFL2', 4);
  await assert.rejects(inspect(bytes), /unsupported model file format/i);
});

test('TFLite rejects out-of-range pointers, vectors, field offsets, and graph references', async () => {
  const root = follow(graphBytes, 0);
  const subgraphs = follow(graphBytes, field(graphBytes, root, 2));
  const main = follow(graphBytes, subgraphs + 4);
  const tensors = follow(graphBytes, field(graphBytes, main, 0));
  const constant = follow(graphBytes, tensors + 8);
  const inputs = follow(graphBytes, field(graphBytes, main, 1));
  const operators = follow(graphBytes, field(graphBytes, main, 3));
  const extended = follow(graphBytes, operators + 8);
  const description = follow(graphBytes, field(graphBytes, root, 3));
  const corruptions = [
    [/out-of-bounds/, (bytes) => bytes.writeUInt32LE(0xfffffffc, 0)],
    [/out-of-bounds/, (bytes) => bytes.writeInt32LE(-0x40000000, root)],
    [/invalid forward offset/, (bytes) => bytes.writeUInt32LE(0, subgraphs + 4)],
    [/out-of-bounds/, (bytes) => bytes.writeUInt32LE(0xffffffff, tensors)],
    [/outside its table/, (bytes) => bytes.writeUInt16LE(0xfffc, fieldSlot(bytes, root, 0))],
    [/invalid tensor index/, (bytes) => bytes.writeInt32LE(-1, inputs + 4)],
    [/invalid tensor buffer index/, (bytes) => bytes.writeUInt32LE(99, field(bytes, constant, 2))],
    [/invalid operator code index/, (bytes) => bytes.writeUInt32LE(99, field(bytes, extended, 0))],
    [/unterminated string/, (bytes) => bytes.writeUInt8(65, description + 4 + bytes.readUInt32LE(description))],
  ];
  for (const [message, corrupt] of corruptions) {
    const bytes = Buffer.from(graphBytes);
    corrupt(bytes);
    await assert.rejects(inspect(bytes), message);
  }
});
