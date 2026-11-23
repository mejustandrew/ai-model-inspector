const utf8 = new TextDecoder('utf-8', { fatal: true });

export function hasNpyMagic(view) {
  return view.byteLength >= 6 && view.getUint32(0) === 0x934e554d && view.getUint16(4) === 0x5059;
}

export class UnsupportedNpyError extends Error {}

function invalidHeader() {
  return new Error('Invalid NPY header.');
}

function decodeHeader(bytes, major) {
  if (bytes.at(-1) !== 10) {
    throw invalidHeader();
  }
  if (major === 3) {
    return utf8.decode(bytes);
  }
  // TextDecoder's "latin1" label maps to Windows-1252. NPY uses ISO-8859-1.
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 4096)));
  }
  return chunks.join('');
}

const escapedCharacters = new Map([
  ['a', '\x07'], ['b', '\b'], ['f', '\f'], ['n', '\n'], ['r', '\r'], ['t', '\t'], ['v', '\v'],
  ['\\', '\\'], ["'", "'"], ['"', '"'],
]);

function decodeEscape(escape) {
  const character = escape[1];
  if (escapedCharacters.has(character)) {
    return escapedCharacters.get(character);
  }
  if (escape.length > 2) {
    const codepoint = Number.parseInt(escape.slice(2), 16);
    if (codepoint <= 0x10ffff) {
      return String.fromCodePoint(codepoint);
    }
  }
  throw invalidHeader();
}

function arrayByteLength(shape, itemSize) {
  if (itemSize === 0 || shape.includes(0)) {
    return 0;
  }
  // An unrepresentable nonzero size cannot fit in a Blob or archive member.
  return shape.reduce((length, dim) => length * dim, itemSize);
}

function parseHeader(text, major) {
  let position = 0;
  const whitespace = /[ \t\r\n]*/y;
  const quoted = /'(?:[^'\\\r\n]|\\.)*'|"(?:[^"\\\r\n]|\\.)*"/y;
  const integer = major < 3 ? /(?:0|[1-9]\d*)L?/y : /(?:0|[1-9]\d*)/y;

  function skipWhitespace() {
    whitespace.lastIndex = position;
    whitespace.exec(text);
    position = whitespace.lastIndex;
  }

  function match(pattern) {
    skipWhitespace();
    pattern.lastIndex = position;
    const token = pattern.exec(text);
    if (token) {
      position = pattern.lastIndex;
    }
    return token?.[0];
  }

  function accept(token) {
    skipWhitespace();
    if (!text.startsWith(token, position)) {
      return false;
    }
    position += token.length;
    return true;
  }

  function requireToken(token) {
    if (!accept(token)) {
      throw invalidHeader();
    }
  }

  function string() {
    const token = match(quoted);
    if (token === undefined) {
      throw invalidHeader();
    }
    return token.slice(1, -1).replace(/\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|U[0-9a-f]{8}|.)/gi, decodeEscape);
  }

  // Return the number of commas so singleton tuples remain distinct from parentheses.
  function sequence(end, read) {
    const values = [];
    let commas = 0;
    while (!accept(end)) {
      values.push(read());
      if (accept(end)) {
        break;
      }
      requireToken(',');
      commas++;
    }
    return { values, commas };
  }

  function shape() {
    requireToken('(');
    const { values, commas } = sequence(')', () => {
      const token = match(integer);
      const dimension = Number(token?.replace(/L$/, ''));
      if (!Number.isSafeInteger(dimension)) {
        throw invalidHeader();
      }
      return dimension;
    });
    if (values.length === 1 && commas === 0) {
      throw invalidHeader();
    }
    return values;
  }

  function fieldName() {
    if (!accept('(')) {
      return string();
    }
    const { values } = sequence(')', string);
    if (values.length !== 2) {
      throw invalidHeader();
    }
    return values;
  }

  function dtype(depth = 0) {
    if (depth === 96) {
      throw new UnsupportedNpyError('The nested NPY dtype exceeds the supported descriptor depth.');
    }
    if (!accept('[')) {
      const descriptor = string();
      if (/^[<>|=]?O\d*$/.test(descriptor)) {
        return { descriptor, hasObject: true, itemSize: 0 };
      }
      const parts = /^[<>|=]?([biufcmMSUV])(\d+)(\[[^\[\]]+\])?$/.exec(descriptor);
      if (!parts || (parts[3] && parts[1] !== 'm' && parts[1] !== 'M')) {
        throw new UnsupportedNpyError('The NPY array has an unsupported dtype descriptor.');
      }
      return { descriptor, hasObject: false, itemSize: Number(parts[2]) * (parts[1] === 'U' ? 4 : 1) };
    }
    let itemSize = 0;
    let hasObject = false;
    const { values: descriptor } = sequence(']', () => {
      requireToken('(');
      const name = fieldName();
      requireToken(',');
      const field = dtype(depth + 1);
      const values = [name, field.descriptor];
      let fieldShape = [];
      const comma = accept(',');
      if (!accept(')')) {
        if (!comma) {
          throw invalidHeader();
        }
        fieldShape = shape();
        values.push(fieldShape);
        accept(',');
        requireToken(')');
      }
      hasObject ||= field.hasObject;
      itemSize += arrayByteLength(fieldShape, field.itemSize);
      return values;
    });
    return { descriptor, hasObject, itemSize };
  }

  requireToken('{');
  const fields = new Map();
  sequence('}', () => {
    const key = string();
    requireToken(':');
    if (fields.has(key)) {
      throw invalidHeader();
    }
    switch (key) {
      case 'shape':
        fields.set(key, shape());
        break;
      case 'descr':
        fields.set(key, dtype());
        break;
      case 'fortran_order':
        if (accept('True')) {
          fields.set(key, true);
        } else {
          requireToken('False');
          fields.set(key, false);
        }
        break;
      default:
        throw invalidHeader();
    }
  });
  skipWhitespace();
  if (fields.size !== 3 || position !== text.length) {
    throw invalidHeader();
  }

  const dimensions = fields.get('shape');
  const fortranOrder = fields.get('fortran_order');
  const { descriptor, hasObject, itemSize } = fields.get('descr');
  return {
    shape: dimensions,
    dtype: descriptor,
    fortranOrder,
    order: fortranOrder ? 'F' : 'C',
    byteLength: hasObject ? null : arrayByteLength(dimensions, itemSize),
  };
}

// read(length) advances a reader positioned at the start of the array.
export async function readNpyHeader(read, size) {
  const magic = new DataView((await read(8)).buffer);
  if (!hasNpyMagic(magic)) {
    throw new Error('Invalid NPY signature.');
  }
  const major = magic.getUint8(6);
  const minor = magic.getUint8(7);
  if (minor !== 0 || major < 1 || major > 3) {
    throw new UnsupportedNpyError(`Unsupported NPY format version ${major}.${minor}.`);
  }
  const lengthBytes = major === 1 ? 2 : 4;
  const length = new DataView((await read(lengthBytes)).buffer);
  const headerLength = lengthBytes === 2 ? length.getUint16(0, true) : length.getUint32(0, true);
  const dataOffset = 8 + lengthBytes + headerLength;
  if (dataOffset > size) {
    throw new Error('Truncated NPY header.');
  }

  const header = parseHeader(decodeHeader(await read(headerLength), major), major);
  if (header.byteLength !== null && header.byteLength > size - dataOffset) {
    throw new Error('Truncated NPY array data.');
  }
  return { ...header, version: `${major}.${minor}` };
}
