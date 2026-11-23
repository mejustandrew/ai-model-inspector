import { createModelReport } from './modelReport.js';

const FORMAT = 'coreml';
const PAGE_SIZE = 16 * 1024;
const LATEST_SPECIFICATION_VERSION = 10;

// CoreML.Specification.Model.Type in Apple's Model.proto.
const modelTypes = new Map([
  [200, 'pipelineClassifier'], [201, 'pipelineRegressor'], [202, 'pipeline'],
  [300, 'glmRegressor'], [301, 'supportVectorRegressor'], [302, 'treeEnsembleRegressor'],
  [303, 'neuralNetworkRegressor'], [304, 'bayesianProbitRegressor'],
  [400, 'glmClassifier'], [401, 'supportVectorClassifier'], [402, 'treeEnsembleClassifier'],
  [403, 'neuralNetworkClassifier'], [404, 'kNearestNeighborsClassifier'],
  [500, 'neuralNetwork'], [501, 'itemSimilarityRecommender'], [502, 'mlProgram'],
  [555, 'customModel'], [556, 'linkedModel'], [560, 'classConfidenceThresholding'],
  [600, 'oneHotEncoder'], [601, 'imputer'], [602, 'featureVectorizer'], [603, 'dictVectorizer'],
  [604, 'scaler'], [606, 'categoricalMapping'], [607, 'normalizer'],
  [609, 'arrayFeatureExtractor'], [610, 'nonMaximumSuppression'], [900, 'identity'],
  [2000, 'textClassifier'], [2001, 'wordTagger'], [2002, 'visionFeaturePrint'],
  [2003, 'soundAnalysisPreprocessing'], [2004, 'gazetteer'], [2005, 'wordEmbedding'],
  [2006, 'audioFeaturePrint'], [3000, 'serializedModel'],
]);

function invalid(detail) {
  return new Error(`Invalid Core ML protobuf: ${detail}.`);
}

function integer(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : value.toString();
}

// Reuse one page for nearby fields. A skipped field advances its enclosing
// cursor by its declared length, so opaque model payloads need no traversal.
class ProtobufReader {
  constructor(file) {
    this.file = file;
    this.pageStart = -1;
  }

  async loadPage(offset) {
    const start = offset - offset % PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, this.file.size);
    this.page = new Uint8Array(await this.file.slice(start, end).arrayBuffer());
    if (this.page.length !== end - start) throw invalid('truncated file page');
    this.pageStart = start;
  }

  hasPage(offset) {
    return this.pageStart >= 0 && offset >= this.pageStart && offset < this.pageStart + this.page.length;
  }

  async varint(cursor) {
    let value = 0n;
    for (let i = 0; i < 10; i++) {
      if (cursor.start >= cursor.end) throw invalid('truncated varint');
      if (!this.hasPage(cursor.start)) await this.loadPage(cursor.start);
      const byte = this.page[cursor.start++ - this.pageStart];
      if (i === 9 && byte > 1) throw invalid('varint exceeds 64 bits');
      value |= BigInt(byte & 127) << BigInt(7 * i);
      if (byte < 128) return value;
    }
  }

  async *fields(range) {
    const cursor = { ...range };
    while (cursor.start < cursor.end) {
      const tag = await this.varint(cursor);
      const number = Number(tag >> 3n);
      const wire = Number(tag & 7n);
      if (number < 1 || number > 0x1fffffff) throw invalid('invalid field number');
      if (wire === 0) {
        yield { number, wire, value: await this.varint(cursor) };
        continue;
      }

      let length;
      if (wire === 2) {
        const size = await this.varint(cursor);
        if (size > BigInt(cursor.end - cursor.start)) throw invalid('field exceeds its enclosing message');
        length = Number(size);
      } else if (wire === 1 || wire === 5) {
        length = wire === 1 ? 8 : 4;
      } else {
        throw invalid(`unsupported wire type ${wire}`);
      }
      const start = cursor.start;
      const end = start + length;
      if (end > cursor.end) throw invalid('field exceeds its enclosing message');
      cursor.start = end;
      yield { number, wire, value: { start, end } };
    }
  }

  async string({ start, end }) {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let value = '';
    try {
      while (start < end) {
        if (!this.hasPage(start)) await this.loadPage(start);
        const next = Math.min(end, this.pageStart + this.page.length);
        value += decoder.decode(this.page.subarray(start - this.pageStart, next - this.pageStart), { stream: true });
        start = next;
      }
      return value + decoder.decode();
    } catch (error) {
      if (error instanceof TypeError) throw invalid('invalid UTF-8 string');
      throw error;
    }
  }

  async floatingPoint({ start, end }) {
    const bytes = await this.file.slice(start, end).arrayBuffer();
    if (bytes.byteLength !== end - start) throw invalid('truncated fixed-width field');
    const view = new DataView(bytes);
    return bytes.byteLength === 4 ? view.getFloat32(0, true) : view.getFloat64(0, true);
  }
}

function fieldValue(field, wire) {
  if (field.wire !== wire) throw invalid(`unexpected wire type for field ${field.number}`);
  return field.value;
}

const string = (reader, field) => reader.string(fieldValue(field, 2));
const unsigned = (_reader, field) => integer(fieldValue(field, 0));
const signed = (_reader, field) => integer(BigInt.asIntN(64, fieldValue(field, 0)));
const bool = (_reader, field) => fieldValue(field, 0) !== 0n;

function enumeration(names) {
  return (_reader, field) => {
    const code = Number(BigInt.asIntN(32, fieldValue(field, 0)));
    return { code, name: names[code] ?? null };
  };
}

function message(schema) {
  return (reader, field, previous) => readMessage(reader, fieldValue(field, 2), schema, previous);
}

// Schema rows describe a named scalar/message, a repeated field, or oneof
// alternatives sharing a property. Repeated message values remain in wire order.
async function readMessage(reader, range, schema, result = {}) {
  for await (const field of reader.fields(range)) {
    const descriptor = schema[field.number];
    if (!descriptor) continue;
    const [key, read, option] = descriptor;
    if (option === 'repeated') {
      (result[key] ??= []).push(await read(reader, field));
    } else if (option) {
      const previous = result[key]?.kind === option ? result[key] : undefined;
      result[key] = { kind: option, ...await read(reader, field, previous) };
    } else {
      result[key] = await read(reader, field, result[key]);
    }
  }
  return result;
}

// CoreML.Specification.FeatureType and related messages in FeatureTypes.proto.
const empty = message({});
const sizeRange = message({ 1: ['lowerBound', unsigned], 2: ['upperBound', signed] });
const imageSize = message({ 1: ['width', unsigned], 2: ['height', unsigned] });
const image = message({
  1: ['width', signed],
  2: ['height', signed],
  3: ['colorSpace', enumeration({ 10: 'GRAYSCALE', 20: 'RGB', 30: 'BGR', 40: 'GRAYSCALE_FLOAT16' })],
  21: ['flexibility', message({ 1: ['sizes', imageSize, 'repeated'] }), 'enumeratedSizes'],
  31: ['flexibility', message({ 1: ['widthRange', sizeRange], 2: ['heightRange', sizeRange] }), 'imageSizeRange'],
});

async function shape(reader, field, dimensions = []) {
  if (field.wire === 0) {
    dimensions.push(signed(reader, field));
  } else {
    const cursor = { ...fieldValue(field, 2) };
    while (cursor.start < cursor.end) {
      dimensions.push(integer(BigInt.asIntN(64, await reader.varint(cursor))));
    }
  }
  return dimensions;
}

const multiArray = message({
  1: ['shape', shape],
  2: ['dataType', enumeration({ 65552: 'FLOAT16', 65568: 'FLOAT32', 65600: 'DOUBLE', 131080: 'INT8', 131104: 'INT32' })],
  21: ['flexibility', message({ 1: ['shapes', message({ 1: ['shape', shape] }), 'repeated'] }), 'enumeratedShapes'],
  31: ['flexibility', message({ 1: ['sizeRanges', sizeRange, 'repeated'] }), 'shapeRange'],
  41: ['defaultOptionalValue', (_reader, field) => ({ value: Number(BigInt.asIntN(32, fieldValue(field, 0))) }), 'int'],
  51: ['defaultOptionalValue', async (reader, field) => ({ value: await reader.floatingPoint(fieldValue(field, 5)) }), 'float'],
  61: ['defaultOptionalValue', async (reader, field) => ({ value: await reader.floatingPoint(fieldValue(field, 1)) }), 'double'],
});
const dictionary = message({ 1: ['keyType', empty, 'int64'], 2: ['keyType', empty, 'string'] });
const sequence = message({ 1: ['elementType', empty, 'int64'], 3: ['elementType', empty, 'string'], 101: ['sizeRange', sizeRange] });
const state = message({ 1: ['arrayType', multiArray] });
const featureType = {
  1: ['value', empty, 'int64'], 2: ['value', empty, 'double'], 3: ['value', empty, 'string'],
  4: ['value', image, 'image'], 5: ['value', multiArray, 'multiArray'], 6: ['value', dictionary, 'dictionary'],
  7: ['value', sequence, 'sequence'], 8: ['value', state, 'state'], 1000: ['isOptional', bool],
};
const feature = message({
  1: ['name', string],
  2: ['shortDescription', string],
  3: ['type', message(featureType)],
});
const functionDescription = message({
  1: ['name', string],
  2: ['inputs', feature, 'repeated'],
  3: ['outputs', feature, 'repeated'],
  4: ['predictedFeatureName', string],
  5: ['predictedProbabilitiesName', string],
  6: ['states', feature, 'repeated'],
});
const metadataSchema = {
  1: ['shortDescription', string],
  2: ['versionString', string],
  3: ['author', string],
  4: ['license', string],
  100: ['userDefined', message({ 1: ['key', string], 2: ['value', string] }), 'repeated'],
};
const modelDescription = {
  1: ['inputs', feature, 'repeated'],
  10: ['outputs', feature, 'repeated'],
  11: ['predictedFeatureName', string],
  12: ['predictedProbabilitiesName', string],
  13: ['states', feature, 'repeated'],
  20: ['functions', functionDescription, 'repeated'],
  21: ['defaultFunctionName', string],
  50: ['trainingInputs', feature, 'repeated'],
  100: ['metadata', message(metadataSchema)],
};

function inspectFeatures(description, keys, partial) {
  for (const key of keys) {
    description[key] ??= [];
    for (const feature of description[key]) {
      if (!feature.name || !feature.type) throw invalid('feature requires a name and type');
      const { value, isOptional = false } = feature.type;
      feature.type = value ?? { kind: 'unknown' };
      feature.isOptional = isOptional;
      const { kind, arrayType } = feature.type;
      if (kind === 'unknown'
        || (kind === 'image' && !feature.type.colorSpace?.name)
        || (kind === 'multiArray' && !feature.type.dataType?.name)
        || (kind === 'state' && !arrayType?.dataType?.name)
        || (kind === 'dictionary' && !feature.type.keyType)
        || (kind === 'sequence' && !feature.type.elementType)) {
        partial('feature_type', 'One or more features have an unsupported or incomplete type description.');
      }
    }
  }
}

export const coremlParser = {
  format: FORMAT,
  probe({ path }) {
    return path.toLowerCase().endsWith('.mlmodel') ? { confidence: 'extension' } : null;
  },
  async parse({ primary: { file, path } }) {
    const reader = new ProtobufReader(file);
    const warnings = new Map();
    const partial = (code, message) => warnings.set(code, { code: `coreml.${code}`, message, path });
    let specificationVersion;
    let isUpdatable = false;
    let description;
    let modelTypeField;
    let unknownTypeField;
    for await (const field of reader.fields({ start: 0, end: file.size })) {
      if (field.number === 1) {
        specificationVersion = fieldValue(field, 0);
      } else if (field.number === 2) {
        description = await readMessage(reader, fieldValue(field, 2), modelDescription, description);
      } else if (field.number === 10) {
        isUpdatable = bool(reader, field);
      } else if (modelTypes.has(field.number)) {
        fieldValue(field, 2);
        modelTypeField = field.number;
      } else if (field.number >= 200 && field.wire === 2) {
        unknownTypeField = field.number;
      }
    }
    if (!specificationVersion || specificationVersion > 0x7fffffffn) throw invalid('invalid specification version');
    if (!description) throw invalid('missing model description');
    if (!modelTypeField && !unknownTypeField) throw invalid('missing model type');
    specificationVersion = Number(specificationVersion);
    if (specificationVersion > LATEST_SPECIFICATION_VERSION) {
      partial('specification_version', `Specification version ${specificationVersion} is newer than the inspected schema.`);
    }

    const { metadata: rawMetadata, ...interfaceDescription } = description;
    interfaceDescription.functions ??= [];
    inspectFeatures(interfaceDescription, ['inputs', 'outputs', 'states', 'trainingInputs'], partial);
    for (const fn of interfaceDescription.functions) {
      if (!fn.name) throw invalid('function requires a name');
      inspectFeatures(fn, ['inputs', 'outputs', 'states'], partial);
    }
    if ((interfaceDescription.functions.length || interfaceDescription.defaultFunctionName)
      && !interfaceDescription.functions.some(({ name }) => name === interfaceDescription.defaultFunctionName)) {
      throw invalid('default function is absent from the function descriptions');
    }
    const interfaces = interfaceDescription.functions.length ? interfaceDescription.functions : [interfaceDescription];
    if (interfaces.some(({ outputs }) => outputs.length === 0)) {
      partial('model_interface', 'One or more Core ML interfaces declare no outputs.');
    }
    const metadata = rawMetadata ? {
      ...rawMetadata,
      userDefined: Object.fromEntries((rawMetadata.userDefined ?? []).map(({ key = '', value = '' }) => [key, value])),
    } : undefined;
    const metadataEntries = metadata ? [
      ...Object.entries(metadata).filter(([key]) => key !== 'userDefined'),
      ...Object.entries(metadata.userDefined).map(([key, value]) => [`userDefined.${key}`, value]),
    ].map(([key, value]) => ({ key, value, valueTypeName: 'string', path })) : undefined;

    const modelType = modelTypes.get(modelTypeField) ?? null;
    if (modelType === null) {
      partial('model_type', `Unrecognized Core ML model type field ${unknownTypeField}.`);
    } else if (modelType === 'linkedModel' || modelType === 'serializedModel') {
      partial('model_payload', 'Only the declared interface and metadata are available for this Core ML model type.');
    }

    return createModelReport(FORMAT, {
      specificationVersion,
      modelType,
      modelTypeField: modelTypeField ?? unknownTypeField,
      isUpdatable,
      description: interfaceDescription,
      metadata,
      metadataEntries,
    }, {
      status: modelType === null ? 'unsupported' : warnings.size ? 'partial' : 'complete',
      warnings: [...warnings.values()],
    });
  },
};
