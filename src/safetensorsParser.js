import { normalizeInputPath } from './modelInput.js';
import { createModelReport } from './modelReport.js';

const PREFIX_BYTES = 8;
// The reference SafeTensors reader limits its JSON header to 100 MB.
const MAX_HEADER_BYTES = 100_000_000;
const decoder = new TextDecoder('utf-8', { fatal: true });
const dtypeBits = new Map([
  ['BOOL', 8], ['U8', 8], ['I8', 8], ['U16', 16], ['I16', 16],
  ['U32', 32], ['I32', 32], ['U64', 64], ['I64', 64],
  ['F16', 16], ['BF16', 16], ['F32', 32], ['F64', 64], ['C64', 64],
  ['F4', 4], ['F6_E2M3', 6], ['F6_E3M2', 6], ['F8_E5M2', 8],
  ['F8_E4M3', 8], ['F8_E8M0', 8], ['F8_E4M3FNUZ', 8], ['F8_E5M2FNUZ', 8],
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isUnsignedInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// JSON.parse validates the syntax but would silently replace duplicate keys.
function checkDuplicateKeys(json, label) {
  const punctuation = /["{}[\],]/g;
  const stringEnd = /["\\]/g;
  const stack = [];
  let token;
  while ((token = punctuation.exec(json))) {
    const frame = stack.at(-1);
    switch (token[0]) {
      case '{':
        stack.push({ keys: new Set(), expectingKey: true });
        break;
      case '[':
        stack.push(null);
        break;
      case '}':
      case ']':
        stack.pop();
        break;
      case ',':
        if (frame) {
          frame.expectingKey = true;
        }
        break;
      case '"': {
        stringEnd.lastIndex = punctuation.lastIndex;
        while (stringEnd.exec(json)[0] === '\\') {
          stringEnd.lastIndex += 1;
        }
        punctuation.lastIndex = stringEnd.lastIndex;
        if (frame?.expectingKey) {
          const key = JSON.parse(json.slice(token.index, stringEnd.lastIndex));
          if (frame.keys.has(key)) {
            throw new Error(label + ' contains duplicate key ' + JSON.stringify(key) + '.');
          }
          frame.keys.add(key);
          frame.expectingKey = false;
        }
        break;
      }
    }
  }
}

export function readJson(bytes, label) {
  let json;
  try {
    json = decoder.decode(bytes);
  } catch {
    throw new Error(label + ' contains invalid UTF-8.');
  }
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error(label + ' contains invalid JSON.');
  }
  if (!isObject(value)) {
    throw new Error(label + ' must be a JSON object.');
  }
  checkDuplicateKeys(json, label);
  return value;
}

export function metadataEntries(metadata, path) {
  return Object.entries(metadata).map(([key, value]) => ({
    key,
    value,
    valueTypeName: typeof value,
    path,
  }));
}

function matchesByteLength(shape, bits, byteLength) {
  if (shape.includes(0)) {
    return byteLength === 0;
  }
  const expectedBits = BigInt(byteLength) * 8n;
  let actualBits = BigInt(bits);
  for (const dimension of shape) {
    actualBits *= BigInt(dimension);
    if (actualBits > expectedBits) {
      return false;
    }
  }
  return actualBits === expectedBits;
}

export async function readHeader(file, path, prefix) {
  const label = 'SafeTensors header in ' + path;
  if (file.size < PREFIX_BYTES) {
    throw new Error(label + ' has a truncated length prefix.');
  }
  const lengthPrefix = prefix ?? new DataView(await file.slice(0, PREFIX_BYTES).arrayBuffer());
  const length = lengthPrefix.getBigUint64(0, true);
  if (length > BigInt(MAX_HEADER_BYTES)) {
    throw new Error(label + ' exceeds the 100 MB format limit.');
  }
  const dataStart = PREFIX_BYTES + Number(length);
  if (length < 2n || dataStart > file.size) {
    throw new Error(label + ' declares an invalid header length.');
  }
  const bytes = new Uint8Array(await file.slice(PREFIX_BYTES, dataStart).arrayBuffer());
  if (bytes[0] !== 0x7b) {
    throw new Error(label + ' must start with a JSON object.');
  }
  const { __metadata__: metadata = {}, ...descriptors } = readJson(bytes, label);
  if (!isObject(metadata) || Object.values(metadata).some((value) => typeof value !== 'string')) {
    throw new Error(label + ' has invalid __metadata__ strings.');
  }

  const payloadBytes = file.size - dataStart;
  const tensors = [];
  for (const [name, descriptor] of Object.entries(descriptors)) {
    const tensorLabel = 'SafeTensors tensor ' + JSON.stringify(name) + ' in ' + path;
    if (!isObject(descriptor)) {
      throw new Error(tensorLabel + ' has an invalid descriptor.');
    }
    const { dtype, shape, data_offsets: offsets } = descriptor;
    const bits = dtypeBits.get(dtype);
    if (bits === undefined) {
      throw new Error(tensorLabel + ' has an unsupported dtype.');
    }
    if (!Array.isArray(shape) || !shape.every(isUnsignedInteger)) {
      throw new Error(tensorLabel + ' has an invalid shape.');
    }
    if (!Array.isArray(offsets) || offsets.length !== 2 || !offsets.every(isUnsignedInteger)) {
      throw new Error(tensorLabel + ' has invalid data offsets.');
    }
    const [start, end] = offsets;
    if (start > end || end > payloadBytes) {
      throw new Error(tensorLabel + ' has data offsets outside the payload or in reverse order.');
    }
    const byteLength = end - start;
    if (!matchesByteLength(shape, bits, byteLength)) {
      throw new Error(tensorLabel + ' has a byte length that does not match its dtype and shape.');
    }
    tensors.push({ name, dtype, shape, offsets, byteLength, path });
  }

  let coveredBytes = 0;
  const byOffset = [...tensors].sort((a, b) => a.offsets[0] - b.offsets[0] || a.offsets[1] - b.offsets[1]);
  for (const { name, offsets: [start, end] } of byOffset) {
    if (start !== coveredBytes) {
      throw new Error(label + ' has a gap or overlap at tensor ' + JSON.stringify(name) + '.');
    }
    coveredBytes = end;
  }
  if (coveredBytes !== payloadBytes) {
    throw new Error(label + ' does not cover the full payload.');
  }
  return { metadataEntries: metadataEntries(metadata, path), tensors };
}

export async function parseSafetensors(file, path = file.name) {
  return createModelReport('safetensors', await readHeader(file, path));
}

function resolveShardPath(reference, indexPath) {
  if (typeof reference !== 'string' || /^[a-z][a-z\d+.-]*:/i.test(reference)) {
    throw new Error('Expected a relative shard path.');
  }
  const directory = indexPath.slice(0, indexPath.lastIndexOf('/') + 1);
  const path = directory + normalizeInputPath(reference);
  if (path === indexPath) {
    throw new Error('The index cannot reference itself as a shard.');
  }
  return path;
}

export async function readIndex({ file, path }) {
  const label = 'SafeTensors index ' + path;
  // An index contains only metadata. Apply the same read bound as for headers.
  if (file.size > MAX_HEADER_BYTES) {
    throw new Error(label + ' exceeds the 100 MB inspection limit.');
  }
  const index = readJson(await file.slice(0, file.size).arrayBuffer(), label);
  const { weight_map: weightMap, metadata = {} } = index;
  if (!isObject(weightMap) || Object.keys(weightMap).length === 0) {
    throw new Error(label + ' must have a nonempty weight_map object.');
  }
  if (!isObject(metadata) || (Object.hasOwn(metadata, 'total_size') && !isUnsignedInteger(metadata.total_size))) {
    throw new Error(label + ' has invalid metadata or total_size.');
  }
  const shards = new Map();
  for (const [name, reference] of Object.entries(weightMap)) {
    let shardPath;
    try {
      shardPath = resolveShardPath(reference, path);
    } catch {
      throw new Error(label + ' has an invalid relative shard path for tensor ' + JSON.stringify(name) + '.');
    }
    if (!shards.has(shardPath)) {
      shards.set(shardPath, new Set());
    }
    shards.get(shardPath).add(name);
  }
  return { metadata, shards };
}

export async function inspectIndex({ primary, entries }, { metadata, shards }) {
  const available = new Map(entries.map((entry) => [entry.path, entry]));
  const warnings = [];
  const tensors = [];
  const reportMetadata = metadataEntries(metadata, primary.path);
  let totalSize = 0n;
  for (const [path, expected] of shards) {
    const entry = available.get(path);
    if (!entry) {
      warnings.push({
        code: 'safetensors.missing_shard',
        message: 'Referenced SafeTensors shard was not selected.',
        path,
      });
      continue;
    }
    let header;
    try {
      header = await readHeader(entry.file, path);
    } catch (error) {
      warnings.push({ code: 'safetensors.invalid_shard', message: error.message, path });
      continue;
    }
    for (const metadataEntry of header.metadataEntries) {
      reportMetadata.push(metadataEntry);
    }
    const missing = new Set(expected);
    const unexpected = [];
    for (const tensor of header.tensors) {
      if (missing.delete(tensor.name)) {
        tensors.push(tensor);
        totalSize += BigInt(tensor.byteLength);
      } else {
        unexpected.push(tensor.name);
      }
    }
    if (missing.size || unexpected.length) {
      // Report counts and one example per discrepancy to keep warnings readable.
      const details = [];
      if (missing.size) {
        details.push(missing.size + ' mapped tensor(s) absent, including ' + JSON.stringify(missing.values().next().value));
      }
      if (unexpected.length) {
        details.push(unexpected.length + ' unmapped tensor(s) in this shard, including ' + JSON.stringify(unexpected[0]));
      }
      warnings.push({
        code: 'safetensors.inconsistent_shard',
        message: 'Shard differs from the index (' + details.join('. ') + ').',
        path,
      });
    }
  }
  if (!warnings.length && metadata.total_size !== undefined && totalSize !== BigInt(metadata.total_size)) {
    warnings.push({
      code: 'safetensors.total_size_mismatch',
      message: 'Index total_size differs from the total tensor bytes in the selected shards.',
      path: primary.path,
    });
  }
  return createModelReport('safetensors', { metadataEntries: reportMetadata, tensors }, {
    status: warnings.length ? 'partial' : 'complete',
    warnings,
  });
}

const isTensorPath = (path) => /\.safetensors$/i.test(path);
const isIndexPath = (path) => /\.safetensors\.index\.json$/i.test(path);

export const safetensorsParser = {
  format: 'safetensors',
  async probe(primary, inputSet, { readPrefix }) {
    const { file, path } = primary;
    const indexHint = isIndexPath(path);
    const tensorHint = isTensorPath(path);
    if (file.size >= PREFIX_BYTES + 2) {
      const prefix = await readPrefix(4);
      const lowerLength = prefix.getUint32(0, true);
      if (lowerLength >= 2 && lowerLength <= MAX_HEADER_BYTES && lowerLength <= file.size - PREFIX_BYTES) {
        try {
          const headerStart = await readPrefix(PREFIX_BYTES + 1);
          if (headerStart.getUint8(PREFIX_BYTES) === 0x7b) {
            const header = await readHeader(file, path, headerStart);
            // Empty or metadata-only headers lack descriptors that identify the format.
            if (header.tensors.length || tensorHint) {
              return { confidence: 'signature', data: { header } };
            }
          }
        } catch {
          // A named input still gets an actionable error when inspected.
        }
      }
    }

    const prefix = await readPrefix(4);
    const looksLikeJson = new TextDecoder().decode(prefix).trimStart().startsWith('{');
    if (indexHint || looksLikeJson) {
      try {
        const index = await readIndex(primary);
        if (indexHint || [...index.shards.keys()].every(isTensorPath)) {
          // Selection grouping can inspect indexes first and omit claimed shards from standalone candidates.
          const companionPaths = [...index.shards.keys()].filter((shardPath) => inputSet.get(shardPath));
          return { confidence: 'signature', companionPaths, data: { index } };
        }
      } catch {
        // A filename hint can still route a malformed index to the inspector.
      }
    }
    return indexHint || tensorHint ? { confidence: 'extension' } : null;
  },
  async parse(group, _inputSet, data) {
    const { primary } = group;
    if (data?.header) {
      return createModelReport('safetensors', data.header);
    }
    if (data?.index || isIndexPath(primary.path)) {
      return inspectIndex(group, data?.index ?? await readIndex(primary));
    }
    return parseSafetensors(primary.file, primary.path);
  },
};
