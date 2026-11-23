import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { createInputSet } from '../src/modelInput.js';
import { modelParserRegistry } from '../src/modelParserRegistry.js';

function varint(value) {
  const bytes = [];
  let remaining = BigInt.asUintN(64, BigInt(value));
  while (remaining > 127n) {
    bytes.push(Number(remaining & 127n) | 128);
    remaining >>= 7n;
  }
  return Buffer.from([...bytes, Number(remaining)]);
}

function integer(field, value) {
  return Buffer.concat([varint(field * 8), varint(value)]);
}

function message(field, ...parts) {
  const payload = Buffer.concat(parts.map((part) => Buffer.from(part)));
  return Buffer.concat([varint(field * 8 + 2), varint(payload.length), payload]);
}

function feature(field, name, type, ...properties) {
  return message(field, message(1, name), ...properties, message(3, type));
}

function set(parts, name = 'model.mlmodel') {
  return createInputSet([new File(parts, name)]);
}

const inspect = (parts) => modelParserRegistry.inspect(set(parts));

test('Core ML uses the .mlmodel extension and reports declared features and metadata', async () => {
  const input = feature(1, 'samples', Buffer.concat([
    message(5, message(1, varint(1), varint(3)), integer(1, 224), integer(2, 65568), message(31,
      message(1, integer(1, 1), integer(2, -1)),
    )),
    integer(1000, 1),
  ]), message(2, 'Input samples'));
  const output = feature(10, 'scores', message(6, message(2)));
  const description = message(2, input, output, message(12, 'scores'), message(100,
    message(1, 'Résumé'),
    message(2, 'v2'),
    message(3, 'Author'),
    message(4, 'MIT'),
    message(100, message(1, 'origin'), message(2, 'local')),
    message(100, message(1, '__proto__'), message(2, 'plain metadata')),
  ));
  const parts = [message(403), description, integer(10, 1), integer(1, 4)];
  assert.equal(await modelParserRegistry.detect(set(parts, 'renamed.bin')), null);
  assert.equal(await modelParserRegistry.detect(set(parts, 'model.mlpackage')), null);
  const detected = await modelParserRegistry.detect(set(parts, 'model.MLMODEL'));
  assert.equal(detected.confidence, 'extension');
  const report = await detected.inspect();
  assert.equal(report.format, 'coreml');
  assert.equal(report.status, 'complete');
  assert.equal(report.specificationVersion, 4);
  assert.equal(report.modelType, 'neuralNetworkClassifier');
  assert.equal(report.modelTypeField, 403);
  assert.equal(report.isUpdatable, true);
  assert.deepEqual(report.capabilities, { metadata: true, tensors: false, graph: false });
  assert.deepEqual(report.description.inputs, [{
    name: 'samples',
    shortDescription: 'Input samples',
    type: {
      kind: 'multiArray',
      shape: [1, 3, 224],
      dataType: { code: 65568, name: 'FLOAT32' },
      flexibility: { kind: 'shapeRange', sizeRanges: [{ lowerBound: 1, upperBound: -1 }] },
    },
    isOptional: true,
  }]);
  assert.deepEqual(report.description.outputs, [{
    name: 'scores',
    type: { kind: 'dictionary', keyType: { kind: 'string' } },
    isOptional: false,
  }]);
  assert.equal(report.description.predictedProbabilitiesName, 'scores');
  assert.equal(report.metadata.shortDescription, 'Résumé');
  assert.equal(report.metadata.versionString, 'v2');
  assert.equal(report.metadata.author, 'Author');
  assert.equal(report.metadata.license, 'MIT');
  assert.equal(Object.getPrototypeOf(report.metadata.userDefined), Object.prototype);
  assert.equal(report.metadata.userDefined.__proto__, 'plain metadata');
  assert.ok(report.metadataEntries.some(({ key, value, path }) =>
    key === 'userDefined.origin' && value === 'local' && path === 'model.MLMODEL'
  ));
});

test('Core ML reports function interfaces including image, sequence, and state types', async () => {
  const inputs = feature(2, 'pixels', message(4,
    integer(1, 80), integer(2, 100), integer(3, 20),
    message(21, message(1, integer(1, 80), integer(2, 100))),
  ));
  const outputs = feature(3, 'tokens', message(7, message(3), message(101, integer(2, -1))));
  const states = feature(6, 'cache', message(8, message(1,
    message(1, varint(2), varint(9007199254740993n)), integer(2, 65552),
  )));
  const report = await inspect([
    integer(1, 9), message(502),
    message(2, message(20, message(1, 'extend'), inputs, outputs, states), message(21, 'extend')),
  ]);
  assert.equal(report.status, 'complete');
  assert.equal(report.modelType, 'mlProgram');
  assert.equal(report.description.defaultFunctionName, 'extend');
  assert.deepEqual(report.description.inputs, []);
  const [fn] = report.description.functions;
  assert.equal(fn.name, 'extend');
  assert.deepEqual(fn.inputs[0].type, {
    kind: 'image', width: 80, height: 100, colorSpace: { code: 20, name: 'RGB' },
    flexibility: { kind: 'enumeratedSizes', sizes: [{ width: 80, height: 100 }] },
  });
  assert.deepEqual(fn.outputs[0].type, {
    kind: 'sequence', elementType: { kind: 'string' }, sizeRange: { upperBound: -1 },
  });
  assert.deepEqual(fn.states[0].type, {
    kind: 'state',
    arrayType: { shape: [2, '9007199254740993'], dataType: { code: 65552, name: 'FLOAT16' } },
  });
});

test('Core ML jumps over a large payload and reads the following description', async () => {
  const reads = [];
  class TrackedFile extends File {
    slice(start, end) {
      reads.push([start, end]);
      return super.slice(start, end);
    }

    arrayBuffer() {
      throw new Error('The Core ML adapter must read file slices.');
    }
  }
  const payload = Buffer.alloc(1024 * 1024);
  const version = integer(1, 1);
  const header = Buffer.concat([varint(500 * 8 + 2), varint(payload.length)]);
  const description = message(2, feature(10, 'output', message(2)));
  const file = new TrackedFile([version, header, payload, description], 'sliced.mlmodel');
  const report = await modelParserRegistry.inspect(createInputSet([file]));
  assert.equal(report.description.outputs[0].name, 'output');
  assert.equal(report.description.outputs[0].type.kind, 'double');
  assert.ok(reads.some(([start]) => start >= payload.length));
  assert.ok(reads.reduce((total, [start, end]) => total + end - start, 0) < payload.length / 10);
});

test('Core ML reads multi-byte tags and UTF-8 strings across file pages', async () => {
  const version = integer(1, 1);
  const firstPageRemainder = 16 * 1024 - 1 - version.length;
  const skipped = message(999, Buffer.alloc(firstPageRemainder - 4));
  assert.equal(skipped.length, firstPageRemainder);
  const author = 'é'.repeat(20 * 1024);
  const report = await inspect([
    version, skipped, message(900),
    message(2, feature(10, 'output', message(1)), message(100, message(3, author))),
  ]);
  assert.equal(report.metadata.author, author);
  assert.equal(report.description.outputs[0].type.kind, 'int64');
});

test('Core ML reports unrecognized and opaque structures', async () => {
  const output = feature(10, 'result', message(3));
  const description = message(2, output);
  const unknown = await inspect([integer(1, 1), description, message(912)]);
  assert.equal(unknown.status, 'unsupported');
  assert.equal(unknown.modelType, null);
  assert.equal(unknown.modelTypeField, 912);
  assert.equal(unknown.warnings[0].code, 'coreml.model_type');
  assert.equal(unknown.description.outputs[0].name, 'result');

  const linked = await inspect([integer(1, 4), description, message(556)]);
  assert.equal(linked.status, 'partial');
  assert.equal(linked.modelType, 'linkedModel');
  assert.equal(linked.warnings[0].code, 'coreml.model_payload');

  const future = await inspect([integer(1, 11), message(2, feature(10, 'result', message(9))), message(900)]);
  assert.equal(future.status, 'partial');
  assert.equal(future.modelType, 'identity');
  assert.deepEqual(future.warnings.map(({ code }) => code), ['coreml.specification_version', 'coreml.feature_type']);
});

test('Core ML rejects malformed data at the file and nested message boundaries', async () => {
  const version = integer(1, 1);
  const description = message(2, feature(10, 'output', message(2)));
  await assert.rejects(inspect([Buffer.from('plain text')]), /Invalid Core ML protobuf/);
  await assert.rejects(inspect([integer(1, 0), description, message(900)]), /invalid specification version/);
  await assert.rejects(inspect([integer(1, -1), description, message(900)]), /invalid specification version/);
  await assert.rejects(inspect([version, message(900)]), /missing model description/);
  await assert.rejects(inspect([version, description]), /missing model type/);
  await assert.rejects(inspect([version, description, integer(900, 0)]), /unexpected wire type/);
  await assert.rejects(inspect([version, description, varint(900 * 8 + 2), varint(9)]), /exceeds its enclosing message/);
  await assert.rejects(inspect([version, message(2, Buffer.from([0x52, 99])), message(900)]), /exceeds its enclosing message/);
  await assert.rejects(inspect([version, message(2, Buffer.from([0x80])), message(900)]), /truncated varint/);
  await assert.rejects(inspect([version, message(2, message(100, message(1, Buffer.from([0xc0])))), message(900)]), /invalid UTF-8/);
});
