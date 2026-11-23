import { Inflate } from 'fflate';
import { normalizeInputPath } from './modelInput.js';

const localSignature = 0x04034b50;
const directorySignature = 0x02014b50;
const endSignature = 0x06054b50;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const supportedFlags = 0x080e; // Compression settings, data descriptor, UTF-8 names.

export class UnsupportedZipError extends Error {}

export function hasZipMarker(view) {
  if (view.byteLength < 4) {
    return false;
  }
  const signature = view.getUint32(0, true);
  return signature === localSignature || signature === endSignature || signature === 0x08074b50;
}

async function readBytes(file, offset, length) {
  return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
}

async function readRecord(file, offset, size, signature) {
  const bytes = await readBytes(file, offset, size);
  if (bytes.length !== size) {
    throw new Error('Truncated NPZ ZIP record.');
  }
  const view = new DataView(bytes.buffer);
  if (view.getUint32(0, true) !== signature) {
    throw new Error('Invalid NPZ ZIP record signature.');
  }
  return view;
}

async function endOfDirectory(file) {
  const footerSize = 22;
  const footerOffset = file.size - footerSize;
  if (footerOffset < 0) {
    throw new Error('Truncated NPZ archive.');
  }

  // NumPy does not write ZIP comments. Start with the fixed-size footer.
  const footer = new DataView((await readBytes(file, footerOffset, footerSize)).buffer);
  if (footer.getUint32(0, true) === endSignature && footer.getUint16(20, true) === 0) {
    return { footer, offset: footerOffset };
  }
  const tailOffset = Math.max(0, footerOffset - 65535);
  const tail = new DataView((await readBytes(file, tailOffset, file.size - tailOffset)).buffer);
  for (let index = tail.byteLength - footerSize; index >= 0; index--) {
    if (tail.getUint32(index, true) === endSignature &&
        index + footerSize + tail.getUint16(index + 20, true) === tail.byteLength) {
      return {
        footer: new DataView(tail.buffer, index, footerSize),
        offset: tailOffset + index,
      };
    }
  }
  throw new Error('Missing NPZ ZIP central directory footer.');
}

function decodeName(bytes, flags) {
  if (!(flags & 0x0800) && bytes.some((byte) => byte > 0x7f)) {
    throw new UnsupportedZipError('Legacy non-ASCII ZIP member names are unsupported.');
  }
  return utf8.decode(bytes);
}

export async function readNpzDirectory(file) {
  const { footer, offset } = await endOfDirectory(file);
  const count = footer.getUint16(10, true);
  const size = footer.getUint32(12, true);
  const start = footer.getUint32(16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) {
    throw new UnsupportedZipError('ZIP64 central directories are unsupported.');
  }
  if (footer.getUint16(4, true) !== 0 || footer.getUint16(6, true) !== 0 ||
      footer.getUint16(8, true) !== count) {
    throw new UnsupportedZipError('Multi-disk ZIP archives are unsupported.');
  }
  const end = start + size;
  if (end !== offset || count * 46 > size) {
    throw new Error('Invalid NPZ ZIP central directory range.');
  }

  const members = [];
  let cursor = start;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end) {
      throw new Error('Truncated NPZ ZIP central directory.');
    }
    const record = await readRecord(file, cursor, 46, directorySignature);
    const flags = record.getUint16(8, true);
    const nameLength = record.getUint16(28, true);
    const nameOffset = cursor + 46;
    cursor = nameOffset + nameLength + record.getUint16(30, true) + record.getUint16(32, true);
    if (cursor > end) {
      throw new Error('Invalid NPZ ZIP central directory entry range.');
    }

    const rawName = await readBytes(file, nameOffset, nameLength);
    const member = {
      rawName,
      flags,
      method: record.getUint16(10, true),
      compressedSize: record.getUint32(20, true),
      size: record.getUint32(24, true),
      disk: record.getUint16(34, true),
      offset: record.getUint32(42, true),
    };
    try {
      member.name = decodeName(rawName, flags);
      const path = member.name.endsWith('/') ? member.name.slice(0, -1) : member.name;
      if (path.includes('\\')) {
        throw new Error('Invalid directory separator in ZIP member path.');
      }
      normalizeInputPath(path);
    } catch {
      member.issue = 'The ZIP member name is invalid or uses an unsupported encoding.';
    }
    members.push(member);
  }
  if (cursor !== end) {
    throw new Error('Unexpected data in the NPZ ZIP central directory.');
  }
  return { members, directoryStart: start };
}

export function blobReader(file, start, size) {
  let position = 0;
  return async (length) => {
    if (length > size - position) {
      throw new Error('Truncated NPY header.');
    }
    const bytes = await readBytes(file, start + position, length);
    position += length;
    return bytes;
  };
}

function deflateReader(file, start, compressedSize) {
  // Push only when more header bytes are needed. A native stream can read
  // ahead through the entire compressed member before yielding its first chunk.
  const end = start + compressedSize;
  let position = start;
  let buffered = new Uint8Array(0);
  const inflater = new Inflate((chunk) => {
    buffered = chunk;
  });
  return async (length) => {
    let remaining = length;
    const chunks = [];
    while (remaining > 0) {
      if (buffered.length === 0) {
        if (position === end) {
          throw new Error('Truncated compressed NPY header.');
        }
        const chunkSize = Math.min(1024, end - position);
        const chunk = await readBytes(file, position, chunkSize);
        position += chunkSize;
        inflater.push(chunk, position === end);
        continue;
      }
      const count = Math.min(remaining, buffered.length);
      chunks.push(buffered.subarray(0, count));
      buffered = buffered.subarray(count);
      remaining -= count;
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  };
}

export async function openNpzMember(file, member, directoryStart) {
  const { offset, compressedSize, size, method, flags, disk, rawName } = member;
  if (disk !== 0 || flags & ~supportedFlags) {
    throw new UnsupportedZipError('The ZIP member uses unsupported flags or spans multiple disks.');
  }
  if (method !== 0 && method !== 8) {
    throw new UnsupportedZipError(`ZIP compression method ${method} is unsupported.`);
  }
  if ([offset, size, compressedSize].includes(0xffffffff)) {
    throw new UnsupportedZipError('ZIP64 central directory entries are unsupported.');
  }
  if (offset + 30 > directoryStart) {
    throw new Error('Invalid NPZ ZIP local header offset.');
  }
  const local = await readRecord(file, offset, 30, localSignature);
  const nameLength = local.getUint16(26, true);
  const dataOffset = offset + 30 + nameLength + local.getUint16(28, true);
  // NumPy can use ZIP64 size placeholders in local headers of ordinary ZIPs.
  // Use the sizes from the central directory and skip the local extra field.
  if (local.getUint16(6, true) !== flags || local.getUint16(8, true) !== method ||
      nameLength !== rawName.length || dataOffset + compressedSize > directoryStart ||
      (method === 0 && size !== compressedSize)) {
    throw new Error('Inconsistent NPZ ZIP local header or member range.');
  }
  const localName = await readBytes(file, offset + 30, nameLength);
  if (!localName.every((byte, index) => rawName[index] === byte)) {
    throw new Error('Inconsistent NPZ ZIP member name.');
  }
  if (method === 0) {
    return blobReader(file, dataOffset, size);
  }
  return deflateReader(file, dataOffset, compressedSize);
}
