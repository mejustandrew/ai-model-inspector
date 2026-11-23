import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { createInputSet } from '../src/modelInput.js';
import { modelParserRegistry } from '../src/modelParserRegistry.js';

function npy({ major = 1, descr = "'<f4'", shape = '(2, 3)', order = 'False', payload = Buffer.alloc(24), header }) {
  const prefix = Buffer.from([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, major, 0, 0, 0, 0, 0]);
  const prefixLength = major === 1 ? 10 : 12;
  const encoding = major === 3 ? 'utf8' : 'latin1';
  const dictionary = header ?? `{'shape': ${shape}, 'descr': ${descr}, 'fortran_order': ${order}, }`;
  const spaces = 64 - (prefixLength + Buffer.byteLength(dictionary, encoding) + 1) % 64;
  const bytes = Buffer.from(dictionary + ' '.repeat(spaces) + '\n', encoding);
  if (major === 1) {
    prefix.writeUInt16LE(bytes.length, 8);
  } else {
    prefix.writeUInt32LE(bytes.length, 8);
  }
  return { payloadOffset: prefixLength + bytes.length, bytes: Buffer.concat([prefix.subarray(0, prefixLength), bytes, payload]) };
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function npz(entries, comment = '') {
  const locals = [];
  const directory = [];
  const ranges = [];
  let offset = 0;
  for (const { name, bytes, method = 0, flags = 0x0800 } of entries) {
    const rawName = Buffer.from(name);
    const encoded = method === 8 ? deflateRawSync(bytes) : bytes;
    const crc = crc32(bytes);
    // Python zipfile uses the ZIP64 local extra for NumPy's streamed writes.
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(45, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(0xffffffff, 18);
    local.writeUInt32LE(0xffffffff, 22);
    local.writeUInt16LE(rawName.length, 26);
    const extra = Buffer.alloc(20);
    extra.writeUInt16LE(1);
    extra.writeUInt16LE(16, 2);
    extra.writeBigUInt64LE(BigInt(bytes.length), 4);
    extra.writeBigUInt64LE(BigInt(encoded.length), 12);
    local.writeUInt16LE(extra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(45, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(encoded.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(rawName.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, rawName, extra, encoded);
    directory.push(central, rawName);
    const start = offset + local.length + rawName.length + extra.length;
    offset = start + encoded.length;
    ranges.push([start, offset]);
  }

  const central = Buffer.concat(directory);
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(entries.length, 8);
  footer.writeUInt16LE(entries.length, 10);
  footer.writeUInt32LE(central.length, 12);
  footer.writeUInt32LE(offset, 16);
  footer.writeUInt16LE(Buffer.byteLength(comment), 20);
  return { bytes: Buffer.concat([...locals, central, footer, Buffer.from(comment)]), ranges };
}

class TrackedFile extends File {
  reads = [];

  slice(start, end) {
    this.reads.push([start, end]);
    return super.slice(start, end);
  }

  arrayBuffer() {
    throw new Error('NumPy inspection must use file slices.');
  }
}

function inspect(file) {
  return modelParserRegistry.inspect(createInputSet([file]));
}

test('detects renamed NPY files and reads only the header', async () => {
  const { bytes, payloadOffset } = npy({ order: 'True' });
  const file = new TrackedFile([bytes], 'weights.onnx');
  const selection = createInputSet([file]);
  const detected = await modelParserRegistry.detect(selection);
  assert.equal(detected.format, 'npy');
  assert.equal(detected.confidence, 'signature');
  const report = await detected.inspect();
  assert.equal(report.status, 'complete');
  assert.deepEqual(report.tensors, [{
    name: 'weights.onnx', path: 'weights.onnx', dtype: '<f4', shape: [2, 3],
    fortranOrder: true, order: 'F', byteLength: 24, version: '1.0',
  }]);
  assert.ok(file.reads.every(([, end]) => end <= payloadOffset));
});

test('reads Latin-1 v2 and UTF-8 v3 structured dtypes and scalar shapes', async () => {
  const latin = npy({ major: 2, shape: '()', descr: "[('café\x80', '>i4'), ('', '|V4')]", payload: Buffer.alloc(8) });
  const report = await inspect(new File([latin.bytes], 'v2.npy'));
  assert.deepEqual(report.tensors[0].shape, []);
  assert.deepEqual(report.tensors[0].dtype, [['café\x80', '>i4'], ['', '|V4']]);
  assert.equal(report.tensors[0].byteLength, 8);
  assert.equal(report.tensors[0].version, '2.0');

  const unicode = npy({
    major: 3,
    shape: '(1,)',
    descr: String.raw`[(('標題', '中心'), [('x\\y\n', '<U2')], (3,)), ('積', '<M8[ns]')]`,
    payload: Buffer.alloc(32),
  });
  const tensor = (await inspect(new File([unicode.bytes], 'v3.npy'))).tensors[0];
  assert.deepEqual(tensor.dtype, [[['標題', '中心'], [['x\\y\n', '<U2']], [3]], ['積', '<M8[ns]']]);
  assert.equal(tensor.byteLength, 32);
  assert.equal(tensor.order, 'C');
});

test('reports object arrays without reading or sizing the serialized payload', async () => {
  const { bytes, payloadOffset } = npy({ shape: '(1,)', descr: "[('objects', '|O')]", payload: Buffer.from('unused pickle bytes') });
  const file = new TrackedFile([bytes], 'object.npy');
  const report = await inspect(file);
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.tensors[0].dtype, [['objects', '|O']]);
  assert.equal(report.tensors[0].byteLength, null);
  assert.equal(report.warnings[0].code, 'numpy.object_array');
  assert.ok(file.reads.every(([, end]) => end <= payloadOffset));
});

test('rejects malformed metadata and reports unsupported versions', async () => {
  const expression = npy({ descr: "(__import__('builtins'), '<i4')" });
  await assert.rejects(inspect(new File([expression.bytes], 'expression.npy')), /Invalid NPY header/);
  const wrongShape = npy({ shape: '(1)' });
  await assert.rejects(inspect(new File([wrongShape.bytes], 'shape.npy')), /Invalid NPY header/);
  const truncated = npy({ shape: '(9, 9)' });
  await assert.rejects(inspect(new File([truncated.bytes], 'truncated.npy')), /Truncated NPY array data/);
  await assert.rejects(inspect(new File([truncated.bytes.subarray(0, 32)], 'header.npy')), /Truncated NPY header/);
  const version = npy({ major: 4 });
  const report = await inspect(new File([version.bytes], 'version.npy'));
  assert.equal(report.status, 'unsupported');
  assert.match(report.warnings[0].message, /version 4.0/);
});

test('reads stored and compressed NPZ member headers with ZIP64 local extras', async () => {
  const payload = randomBytes(256 * 1024);
  const array = npy({ descr: "'|u1'", shape: `(${payload.length},)`, payload });
  for (const method of [0, 8]) {
    const archive = npz([{ name: '層/kernel.npy', bytes: array.bytes, method }]);
    const file = new TrackedFile([archive.bytes], 'weights.NPZ');
    const report = await inspect(file);
    const [start, end] = archive.ranges[0];
    const dataReads = file.reads.filter(([from, to]) => to > start && from < end);
    assert.equal(report.format, 'npz');
    assert.equal(report.status, 'complete');
    assert.deepEqual(report.tensors.map(({ name, path, shape, dtype, byteLength }) =>
      ({ name, path, shape, dtype, byteLength })), [{
      name: '層/kernel', path: '層/kernel.npy', shape: [payload.length], dtype: '|u1', byteLength: payload.length,
    }]);
    assert.ok(dataReads.length);
    // Deflate can begin with a stored block up to 65,535 bytes long.
    const cap = method === 0 ? array.payloadOffset : 66 * 1024;
    assert.ok(dataReads.every(([, to]) => to <= start + cap), JSON.stringify(dataReads));
  }
});

test('stops reading compressed data once the header has been inflated', async () => {
  const payload = Buffer.alloc(4 * 1024 * 1024);
  const array = npy({ descr: "'|u1'", shape: `(${payload.length},)`, payload });
  const archive = npz([{ name: 'weights.npy', bytes: array.bytes, method: 8 }]);
  const file = new TrackedFile([archive.bytes], 'compressible.npz');
  assert.equal((await inspect(file)).status, 'complete');
  const [start, end] = archive.ranges[0];
  const dataReads = file.reads.filter(([from, to]) => to > start && from < end);
  assert.ok(end - start > 1024);
  assert.deepEqual(dataReads, [[start, start + 1024]]);
});

test('detects renamed NPZ from directory names and reuses the directory at inspection', async () => {
  const array = npy({});
  const entry = { name: 'model.npy', bytes: array.bytes };
  const archive = npz([entry]);
  const file = new TrackedFile([archive.bytes], 'renamed.bin');
  const detection = await modelParserRegistry.detect(createInputSet([file]));
  const [start, end] = archive.ranges[0];
  assert.equal(detection.format, 'npz');
  assert.equal(detection.confidence, 'signature');
  assert.ok(file.reads.every(([from, to]) => to <= start || from >= end));

  file.reads.length = 0;
  assert.equal((await detection.inspect()).status, 'complete');
  assert.ok(file.reads.every(([, to]) => to <= start + array.payloadOffset));
  for (const entries of [
    [{ name: 'other.txt', bytes: array.bytes }],
    [entry, { name: 'other.txt', bytes: array.bytes }],
  ]) {
    const unrelated = new File([npz(entries).bytes], 'unrelated.zip');
    assert.equal(await modelParserRegistry.detect(createInputSet([unrelated])), null);
  }
});

test('reports unsupported or malformed members while inspecting other arrays', async () => {
  const array = npy({});
  const archive = npz([
    { name: 'okay.npy', bytes: array.bytes },
    { name: 'notes.txt', bytes: Buffer.from('hello') },
    { name: 'odd.npy', bytes: array.bytes, method: 12 },
    { name: 'bad.npy', bytes: Buffer.from('nonsense') },
    { name: '../escaped.npy', bytes: array.bytes },
  ], 'ZIP comment');
  const report = await inspect(new File([archive.bytes], 'mixed.npz'));
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.tensors.map(({ name }) => name), ['okay']);
  assert.deepEqual(report.warnings.map(({ code, path }) => [code, path]), [
    ['npz.unsupported_member', 'notes.txt'],
    ['npz.unsupported_member', 'odd.npy'],
    ['npz.invalid_member', 'bad.npy'],
    ['npz.invalid_member_name', 'mixed.npz'],
  ]);
});

test('isolates invalid ZIP offsets, rejects duplicate names, and recognizes empty NPZ archives', async () => {
  const array = npy({});
  const entries = [
    { name: 'offset.npy', bytes: array.bytes },
    { name: 'dupe.npy', bytes: array.bytes },
    { name: 'dupe.npy', bytes: array.bytes },
  ];
  const archive = npz(entries);
  const directoryStart = archive.bytes.readUInt32LE(archive.bytes.length - 6);
  archive.bytes.writeUInt32LE(directoryStart, directoryStart + 42);
  const report = await inspect(new File([archive.bytes], 'offsets.npz'));
  assert.equal(report.status, 'unsupported');
  assert.equal(report.capabilities.tensors, false);
  assert.deepEqual(report.warnings.map(({ code }) => code), [
    'npz.invalid_member', 'npz.duplicate_member', 'npz.duplicate_member',
  ]);

  const empty = await inspect(new File([npz([]).bytes], 'empty.npz'));
  assert.equal(empty.status, 'complete');
  assert.deepEqual(empty.tensors, []);
});
