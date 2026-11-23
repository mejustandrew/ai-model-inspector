import { createModelReport } from './modelReport.js';
import { builtinOperators, tensorTypes } from './tfliteEnums.js';

const FORMAT = 'tflite';
const MAGIC = 0x54464c33; // TFL3
const HEADER_SIZE = 8;
const EXTENDED_CODE_PLACEHOLDER = 127;
const PAGE_SIZE = 16 * 1024;
const CACHED_PAGES = 8;

function invalid(detail) {
  return new Error(`Invalid TFLite FlatBuffer: ${detail}.`);
}

// FlatBuffer offsets use little-endian integers. Read only pages touched by
// graph descriptors and keep the cache bounded while traversing large models.
class FlatBufferReader {
  constructor(file) {
    this.file = file;
    this.pages = new Map();
  }

  checkRange(offset, length, alignment = 1) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset % alignment !== 0
      || length < 0 || length > this.file.size - offset) {
      throw invalid('unaligned or out-of-bounds data');
    }
  }

  async page(offset) {
    const start = offset - offset % PAGE_SIZE;
    let view = this.pages.get(start);
    if (view) {
      this.pages.delete(start);
    } else {
      const end = Math.min(start + PAGE_SIZE, this.file.size);
      view = new DataView(await this.file.slice(start, end).arrayBuffer());
      if (view.byteLength !== end - start) throw invalid('truncated page');
      if (this.pages.size === CACHED_PAGES) {
        this.pages.delete(this.pages.keys().next().value);
      }
    }
    this.pages.set(start, view);
    return new DataView(view.buffer, offset - start);
  }

  async reference(offset, minimum) {
    this.checkRange(offset, 4, 4);
    const relative = (await this.page(offset)).getUint32(0, true);
    const target = offset + relative;
    if (relative < 4 || target < minimum) throw invalid('invalid forward offset');
    this.checkRange(target, 4, 4);
    return target;
  }

  async table(start) {
    const distance = (await this.page(start)).getInt32(0, true);
    const vtable = start - distance;
    this.checkRange(vtable, 4, 2);
    if (vtable < HEADER_SIZE) throw invalid('invalid vtable offset');
    const size = (await this.page(vtable)).getUint16(0, true);
    const objectSize = (await this.page(vtable + 2)).getUint16(0, true);
    this.checkRange(vtable, size, 2);
    this.checkRange(start, objectSize, 4);
    const end = start + objectSize;
    if (size < 4 || size % 2 !== 0 || objectSize < 4
      || (vtable < end && start < vtable + size)) {
      throw invalid('invalid vtable or object size');
    }
    return { start, end, vtable, size };
  }

  async field(table, index, width, readValue) {
    const entry = 4 + 2 * index;
    if (entry >= table.size) return undefined;
    const relative = (await this.page(table.vtable + entry)).getUint16(0, true);
    if (relative === 0) return undefined;
    const offset = table.start + relative;
    if (relative < 4 || offset % width !== 0 || offset + width > table.end) {
      throw invalid('field extends outside its table or is unaligned');
    }
    return readValue(offset);
  }

  scalar(table, index, kind) {
    const width = kind.endsWith('8') ? 1 : 4;
    return this.field(table, index, width, async (offset) => (await this.page(offset))[kind](0, true));
  }

  fieldReference(table, index) {
    return this.field(table, index, 4, (offset) => this.reference(offset, table.end));
  }

  async vector(table, index) {
    const offset = await this.fieldReference(table, index);
    if (offset === undefined) return null;
    const count = (await this.page(offset)).getUint32(0, true);
    const start = offset + 4;
    this.checkRange(start, count * 4, 4);
    return { start, count, end: start + count * 4 };
  }

  async tables(table, index, readTable) {
    const vector = await this.vector(table, index);
    const values = [];
    if (vector) {
      for (let offset = vector.start; offset < vector.end; offset += 4) {
        const target = await this.reference(offset, vector.end);
        values.push(await readTable(await this.table(target), values.length));
      }
    }
    return values;
  }

  async intVector(table, index) {
    const vector = await this.vector(table, index);
    if (!vector) return null;
    const values = [];
    for (let offset = vector.start; offset < vector.end;) {
      const page = await this.page(offset);
      const length = Math.min(vector.end - offset, page.byteLength);
      for (let i = 0; i < length; i += 4) values.push(page.getInt32(i, true));
      offset += length;
    }
    return values;
  }

  async string(table, index) {
    const start = await this.fieldReference(table, index);
    if (start === undefined) return null;
    const length = (await this.page(start)).getUint32(0, true);
    const end = start + 4 + length;
    this.checkRange(start + 4, length + 1);
    if ((await this.page(end)).getUint8(0) !== 0) throw invalid('unterminated string');
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let value = '';
    try {
      for (let offset = start + 4; offset < end;) {
        const page = await this.page(offset);
        const length = Math.min(end - offset, page.byteLength);
        value += decoder.decode(new Uint8Array(page.buffer, page.byteOffset, length), { stream: true });
        offset += length;
      }
      return value + decoder.decode();
    } catch (error) {
      if (error instanceof TypeError) throw invalid('invalid UTF-8 string');
      throw error;
    }
  }
}

async function readOperatorCode(reader, table, index, warn) {
  // TensorFlow takes the larger value to support both legacy byte codes and
  // extended int32 codes introduced by the v3a revision.
  const code = Math.max(
    await reader.scalar(table, 0, 'getInt8') ?? 0,
    await reader.scalar(table, 3, 'getInt32') ?? 0,
  );
  const customCode = await reader.string(table, 1);
  const version = await reader.scalar(table, 2, 'getInt32') ?? 1;
  const builtin = code === EXTENDED_CODE_PLACEHOLDER ? null : builtinOperators[code] ?? null;
  if (!builtin) {
    warn('unknown_operator_code', 'At least one operator code has no recognized built-in name.');
  } else if (builtin === 'CUSTOM' || builtin === 'DELEGATE') {
    warn('custom_operator', 'Custom or delegated operators are listed by code. Their implementations and options are unavailable.');
  }
  return { index, code, builtin, customCode, version };
}

async function readTensor(reader, table, index, subgraphIndex, bufferCount, warn) {
  const shape = await reader.intVector(table, 0);
  const typeCode = await reader.scalar(table, 1, 'getInt8') ?? 0;
  const dtype = tensorTypes[typeCode] ?? null;
  if (!dtype) warn('unknown_tensor_type', 'At least one tensor uses an unrecognized data type.');
  const bufferIndex = await reader.scalar(table, 2, 'getUint32') ?? 0;
  if (bufferIndex !== 0 && bufferIndex >= bufferCount) throw invalid('invalid tensor buffer index');
  const name = await reader.string(table, 3);
  const hasQuantization = await reader.fieldReference(table, 4) !== undefined;
  const variable = Boolean(await reader.scalar(table, 5, 'getUint8'));
  const sparse = await reader.fieldReference(table, 6) !== undefined;
  const shapeSignature = await reader.intVector(table, 7);
  const hasRank = Boolean(await reader.scalar(table, 8, 'getUint8') || shape?.length);
  const variants = await reader.vector(table, 9);
  const externalBufferId = await reader.scalar(table, 10, 'getUint32') ?? 0;
  if (hasQuantization) warn('quantization', 'Quantization descriptors are present. Their parameters are unavailable.');
  if (sparse) warn('sparsity', 'Sparse tensors are identified. Their sparse storage layout is unavailable.');
  if (variants?.count) warn('variant_tensors', 'Nested variant tensor descriptors are unavailable.');
  if (externalBufferId) warn('external_buffers', 'External weight buffers are unavailable for inspection.');
  return {
    index, subgraphIndex, name, dtype, typeCode, shape: shape ?? (hasRank ? [] : null),
    shapeSignature, hasRank, bufferIndex, externalBufferId, variable, hasQuantization, sparse,
  };
}

async function readTensorIndices(reader, table, field, count, optional = false) {
  const indices = await reader.intVector(table, field) ?? [];
  for (const index of indices) {
    if (optional && index === -1) continue;
    if (index < 0 || index >= count) throw invalid('invalid tensor index');
  }
  return indices;
}

async function readSubgraph(reader, table, index, operatorCodes, bufferCount, warn) {
  const tensors = await reader.tables(table, 0, (tensor, tensorIndex) =>
    readTensor(reader, tensor, tensorIndex, index, bufferCount, warn)
  );
  const inputs = await readTensorIndices(reader, table, 1, tensors.length);
  const outputs = await readTensorIndices(reader, table, 2, tensors.length);
  const operators = await reader.tables(table, 3, async (operator, operatorIndex) => {
    const opcodeIndex = await reader.scalar(operator, 0, 'getUint32') ?? 0;
    if (!operatorCodes[opcodeIndex]) throw invalid('invalid operator code index');
    return {
      index: operatorIndex,
      opcodeIndex,
      inputs: await readTensorIndices(reader, operator, 1, tensors.length, true),
      outputs: await readTensorIndices(reader, operator, 2, tensors.length),
    };
  });
  const name = await reader.string(table, 4);
  return { index, name, tensors, inputs, outputs, operators };
}

async function inspectTflite({ path, file }) {
  const reader = new FlatBufferReader(file);
  const root = await reader.table(await reader.reference(0, HEADER_SIZE));
  const version = await reader.scalar(root, 0, 'getUint32') ?? 0;
  const metadataEntries = [{ key: 'tflite.version', value: version, path }];
  const warnings = new Map();
  const warn = (code, message) => warnings.set(code, { code: `${FORMAT}.${code}`, message, path });
  if (version !== 3) {
    warn('unsupported_version', `TFLite schema version ${version} is unsupported. This inspector reads version 3.`);
    return createModelReport(FORMAT, { metadataEntries }, { status: 'unsupported', warnings: [...warnings.values()] });
  }

  const operatorCodes = await reader.tables(root, 1, (table, index) => readOperatorCode(reader, table, index, warn));
  const description = await reader.string(root, 3);
  if (description !== null) metadataEntries.push({ key: 'tflite.description', value: description, path });
  // Only the vector descriptor is needed to validate tensor buffer indices.
  const bufferCount = (await reader.vector(root, 4))?.count ?? 0;
  const subgraphs = await reader.tables(root, 2, (table, index) =>
    readSubgraph(reader, table, index, operatorCodes, bufferCount, warn)
  );
  const legacyMetadata = await reader.vector(root, 5);
  const embeddedMetadata = await reader.vector(root, 6);
  if (legacyMetadata?.count || embeddedMetadata?.count) {
    warn('embedded_metadata', 'Embedded metadata buffers are unavailable for inspection.');
  }
  if ((await reader.vector(root, 7))?.count) {
    warn('signature_defs', 'Signature aliases are unavailable. The subgraph interfaces use tensor indices.');
  }
  const externalGroups = await reader.vector(root, 8);
  const externalBuffers = await reader.vector(root, 9);
  if (externalGroups?.count || externalBuffers?.count) {
    warn('external_buffers', 'External weight buffers are unavailable for inspection.');
  }
  if (!subgraphs.length) warn('missing_subgraphs', 'The model has no subgraphs to inspect.');
  return createModelReport(FORMAT, {
    metadataEntries,
    tensors: subgraphs.flatMap(({ tensors }) => tensors),
    graph: { subgraphs, operatorCodes, bufferCount },
  }, { status: warnings.size ? 'partial' : 'complete', warnings: [...warnings.values()] });
}

export const tfliteParser = {
  format: FORMAT,
  async probe({ path, file }, _inputSet, { readPrefix }) {
    if (file.size < HEADER_SIZE) return null;
    if (!path.toLowerCase().endsWith('.tflite')) {
      const root = (await readPrefix(4)).getUint32(0, true);
      if (root < HEADER_SIZE || root % 4 !== 0) return null;
    }
    return (await readPrefix(HEADER_SIZE)).getUint32(4) === MAGIC ? { confidence: 'signature' } : null;
  },
  parse({ primary }) {
    return inspectTflite(primary);
  },
};
