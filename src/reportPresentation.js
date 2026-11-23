const UNKNOWN = 'Unavailable';

export function formatShape(shape) {
  if (shape == null) return 'Unknown rank';
  if (shape.length === 0) return 'Scalar';
  return shape.map((dimension) => dimension === -1 || dimension === '?' ? '?' : dimension).join(' × ');
}

function formatDtype(dtype) {
  return Array.isArray(dtype) ? JSON.stringify(dtype) : dtype ?? UNKNOWN;
}

function table(id, title, description, columns, rows, empty = 'No entries were declared.') {
  return { id, title, description, columns, rows, empty };
}

function tensorTable(result) {
  const { format, tensors } = result;
  if (!result.capabilities.tensors) return null;
  if (format === 'gguf') {
    return table('tensors', 'Tensor Index', 'Offsets are relative to the tensor data section.',
      ['Name', 'Shape', 'GGML type ID', 'Offset (bytes)'],
      tensors.map(({ name, dimensions, ggmlType, offset }) => [name, formatShape(dimensions), ggmlType, offset]),
      'This file declares no tensors.');
  }
  if (format === 'tflite') {
    return table('tensors', 'Tensors', 'A question mark marks a dynamic dimension. Shapes in parentheses are the stored shapes.',
      ['Tensor', 'Subgraph', 'Data type', 'Shape', 'Buffer'],
      tensors.map((tensor) => [
        indexedName(tensor.index, tensor.name), tensor.subgraphIndex, tfliteDtype(tensor),
        tfliteShape(tensor), tensor.bufferIndex,
      ]));
  }
  const isNumpy = format === 'npy' || format === 'npz';
  return table('tensors', isNumpy ? 'Arrays' : 'Tensors',
    isNumpy ? 'Array descriptors from NPY headers.' : 'Byte ranges are relative to the tensor payload in each file. End offsets are exclusive.',
    ['Name', 'Data type', 'Shape', isNumpy ? 'Order' : 'Byte range', 'Size (bytes)', format === 'npz' ? 'Archive member' : 'File'],
    tensors.map(({ name, dtype, shape, order, offsets, byteLength, path }) => [
      name, formatDtype(dtype), formatShape(shape),
      isNumpy ? order : `[${offsets[0]}, ${offsets[1]})`, byteLength ?? UNKNOWN, path,
    ]),
    result.status === 'partial' ? 'No descriptors could be inspected from the selected files.' : 'No descriptors were declared.');
}

function indexedName(id, name) {
  return name ? `#${id} · ${name}` : `#${id}`;
}

function tfliteDtype(tensor) {
  return tensor.dtype ?? `Unknown type (code ${tensor.typeCode})`;
}

function tfliteShape(tensor) {
  return tensor.shapeSignature?.includes(-1)
    ? `${formatShape(tensor.shapeSignature)} (stored: ${formatShape(tensor.shape)})`
    : formatShape(tensor.shape);
}

function tfliteOperator(code) {
  const name = code.customCode || code.builtin || `Unknown opcode ${code.code}`;
  return `${name} (v${code.version})`;
}

function tfliteTables({ subgraphs, operatorCodes }) {
  const interfaceRows = [];
  const operators = [];
  for (const graph of subgraphs) {
    const label = indexedName(graph.index, graph.name);
    const describeTensor = (index) => index === -1 ? 'Optional input omitted' : indexedName(index, graph.tensors[index].name);
    for (const [direction, indices] of [['Input', graph.inputs], ['Output', graph.outputs]]) {
      for (const index of indices) {
        const tensor = graph.tensors[index];
        interfaceRows.push([direction, label, describeTensor(index), tfliteDtype(tensor), tfliteShape(tensor)]);
      }
    }
    for (const operator of graph.operators) {
      operators.push([
        label, operator.index, tfliteOperator(operatorCodes[operator.opcodeIndex]),
        operator.inputs.map(describeTensor).join('\n') || 'None', operator.outputs.map(describeTensor).join('\n') || 'None',
      ]);
    }
  }
  return [
    table('interface', 'Graph Inputs & Outputs', 'Tensor interfaces declared by each subgraph.',
      ['Direction', 'Subgraph', 'Tensor', 'Data type', 'Shape'], interfaceRows),
    table('subgraphs', 'Subgraphs', 'Counts come from each subgraph’s declared vectors.',
      ['Subgraph', 'Tensors', 'Inputs', 'Outputs', 'Operators'],
      subgraphs.map((graph) => [
        indexedName(graph.index, graph.name), graph.tensors.length, graph.inputs.length, graph.outputs.length, graph.operators.length,
      ])),
    table('operators', 'Operators', 'Operator codes and subgraph-local tensor references.',
      ['Subgraph', 'Index', 'Operator', 'Inputs', 'Outputs'], operators),
  ];
}

function formatPort(port) {
  return [indexedName(port.id, port.names.join(', ')), formatDtype(port.dtype), formatShape(port.shape)].join(' · ');
}

function openvinoTables({ graph, weights }) {
  const layers = new Map(graph.layers.map((layer) => [layer.id, layer]));
  const endpoint = (id, port) => `${indexedName(id ?? '?', layers.get(id)?.name)} · port ${port ?? '?'}`;
  return [
    table('interface', 'Graph Inputs & Outputs', 'Interface ports derived from the top-level IR graph.',
      ['Direction', 'Name', 'Data type', 'Shape', 'Layer and port'],
      graph.interface.map((port) => [
        port.direction, port.names.join(', ') || port.name || '(unnamed)', formatDtype(port.dtype),
        formatShape(port.shape), endpoint(port.layerId, port.portId),
      ])),
    table('layers', 'Graph Layers', 'The IR declares these top-level layers and their ports.',
      ['Layer', 'Type', 'Version', 'Input ports', 'Output ports'],
      graph.layers.map((layer) => [
        indexedName(layer.id, layer.name), layer.type, layer.version ?? UNKNOWN,
        layer.inputs.map(formatPort).join('\n') || 'None', layer.outputs.map(formatPort).join('\n') || 'None',
      ])),
    table('connections', 'Graph Connections', 'Edges declared between top-level layer ports.',
      ['From', 'To'], graph.edges.map((edge) => [
        endpoint(edge.fromLayer, edge.fromPort), endpoint(edge.toLayer, edge.toPort),
      ])),
    table('weights', 'Weight Ranges', `Byte ranges declared for ${weights.path}. End offsets are exclusive.`,
      ['Layer', 'Kind', 'Data type', 'Shape', 'Byte range', 'Size (bytes)', 'Validation'], weights.ranges.map((range) => {
        const layer = layers.get(range.layerId);
        const port = range.kind === 'Const' && layer?.outputs.length === 1 ? layer.outputs[0] : null;
        const start = range.offset;
        const end = range.offset == null || range.size == null ? null : range.offset + range.size;
        return [
          indexedName(range.layerId, layer?.name), range.kind, formatDtype(port?.dtype),
          port ? formatShape(port.shape) : UNKNOWN,
          Number.isSafeInteger(end) ? `[${start}, ${end})` : UNKNOWN, range.size ?? UNKNOWN,
          { validated: 'Validated', unverified: 'Unverified', invalid: 'Invalid declaration', out_of_bounds: 'Outside BIN' }[range.status],
        ];
      })),
  ];
}

const CORE_ML_DIRECTIONS = {
  inputs: 'Input', outputs: 'Output', states: 'State', trainingInputs: 'Training input',
};

function describeRange(range) {
  if (!range) return UNKNOWN;
  const end = range.upperBound;
  return `${range.lowerBound ?? 0}–${end === -1 ? 'unbounded' : end ?? 0}`;
}

function describeCoreMlType(type) {
  const kindLabels = { int64: 'Int64', double: 'Double', string: 'String', unknown: 'Unknown type' };
  const array = type.kind === 'state' ? type.arrayType : type.kind === 'multiArray' ? type : null;
  if (array) {
    const { shape, dataType, flexibility } = array;
    const details = [shape == null ? null : formatShape(shape)];
    if (flexibility?.kind === 'shapeRange') details.push((flexibility.sizeRanges ?? []).map(describeRange).join(' × '));
    if (flexibility?.kind === 'enumeratedShapes') {
      details.push((flexibility.shapes ?? []).map((entry) => formatShape(entry.shape)).join(' or '));
    }
    return [type.kind === 'state' ? 'State array' : 'Multi-array',
      dataType?.name ?? (dataType ? `Type ${dataType.code}` : null), ...details].filter(Boolean).join(' · ');
  }
  if (type.kind === 'image') {
    const { width, height, colorSpace, flexibility } = type;
    const details = [colorSpace?.name, width != null || height != null ? `${width ?? '?'} × ${height ?? '?'}` : null];
    if (flexibility?.kind === 'imageSizeRange') details.push(`${describeRange(flexibility.widthRange)} × ${describeRange(flexibility.heightRange)}`);
    if (flexibility?.kind === 'enumeratedSizes') {
      details.push((flexibility.sizes ?? []).map((size) => `${size.width ?? '?'} × ${size.height ?? '?'}`).join(' or '));
    }
    return ['Image', ...details].filter(Boolean).join(' · ');
  }
  if (type.kind === 'dictionary') return `Dictionary · ${kindLabels[type.keyType?.kind] ?? 'Unknown key type'} keys`;
  if (type.kind === 'sequence') return `Sequence · ${kindLabels[type.elementType?.kind] ?? 'Unknown element type'} · ${describeRange(type.sizeRange)} elements`;
  return kindLabels[type.kind] ?? type.kind;
}

function coreMlInterfaces(description) {
  return [
    [null, description],
    ...description.functions.map((fn) => [fn.name, fn]),
  ];
}

function coreMlTable(description) {
  const rows = [];
  for (const [name, scope] of coreMlInterfaces(description)) {
    const label = name == null ? 'Model' : name === description.defaultFunctionName ? `${name} (default)` : name;
    for (const [key, direction] of Object.entries(CORE_ML_DIRECTIONS)) {
      for (const feature of scope[key] ?? []) {
        const type = describeCoreMlType(feature.type) + (feature.isOptional ? ' · Optional' : '');
        rows.push([direction, label, feature.name, type, feature.shortDescription || '']);
      }
    }
  }
  return table('interface', 'Declared Interface', 'Features from the model and its declared functions.',
    ['Direction', 'Scope', 'Name', 'Type', 'Description'], rows, 'No interface features were declared.');
}

export function getReportTables(result) {
  const tables = [tensorTable(result)];
  if (result.capabilities.graph && result.format === 'tflite') tables.push(...tfliteTables(result.graph));
  if (result.capabilities.graph && result.format === 'openvino') tables.push(...openvinoTables(result));
  if (result.format === 'coreml' && result.description) tables.push(coreMlTable(result.description));
  return tables.filter(Boolean);
}

export function getOverviewFields(result) {
  const { format, graph, weights, description } = result;
  const fields = [];
  if (result.capabilities.tensors) {
    fields.push([format === 'npy' || format === 'npz' ? 'Arrays inspected' : 'Tensor descriptors inspected', result.tensors.length]);
  }
  if (result.capabilities.graph && format === 'tflite') {
    fields.push(['Subgraphs', graph.subgraphs.length], ['Operator codes', graph.operatorCodes.length], ['Buffers declared', graph.bufferCount]);
  }
  if (result.capabilities.graph && format === 'openvino') {
    fields.push(['Layers declared', graph.layers.length], ['Connections declared', graph.edges.length], ['Weight ranges declared', weights.ranges.length]);
    if (weights.byteLength != null) fields.push(['BIN size (bytes)', weights.byteLength]);
  }
  if (format === 'coreml') {
    fields.push(['Specification version', result.specificationVersion], ['Model type', result.modelType ?? `Unknown (field ${result.modelTypeField})`]);
    if (description?.functions.length) fields.push(['Functions declared', description.functions.length]);
    if (description?.defaultFunctionName) fields.push(['Default function', description.defaultFunctionName]);
  }
  if (format === 'mlx' && result.config) {
    if (typeof result.config.model_type === 'string') fields.push(['Model type', result.config.model_type]);
    const architectures = Array.isArray(result.config.architectures)
      ? result.config.architectures.filter((value) => typeof value === 'string' && value.trim()) : [];
    if (architectures.length) fields.push(['Architectures', architectures.join(', ')]);
  }
  return fields;
}

function normalizedValue(value) {
  if (Array.isArray(value)) return value.map(normalizedValue);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalizedValue(value[key])]));
}

function canonical(value) {
  return JSON.stringify(normalizedValue(value));
}

function compareKey(section, ...parts) {
  return section + parts.map((part) => `[${JSON.stringify(part)}]`).join('');
}

function collectRecords(records) {
  const collections = new Map();
  for (const [key, value] of records) {
    const values = collections.get(key) ?? [];
    values.push(value);
    collections.set(key, values);
  }
  return new Map([...collections].map(([key, values]) => {
    if (values.length === 1) return [key, values];
    const sorted = values.map((value) => [canonical(value), value]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return [key, sorted.map(([, value]) => value)];
  }));
}

function tensorRecords({ format, tensors }) {
  return tensors.map((tensor) => {
    const { name, path, subgraphIndex, index, ...descriptor } = tensor;
    if (format === 'npy') return ['array', descriptor];
    if (format === 'tflite') {
      return [compareKey('subgraphs', subgraphIndex) + compareKey('.tensors', index), { name, ...descriptor }];
    }
    return [compareKey(format === 'npz' ? 'arrays' : 'tensors', name), descriptor];
  });
}

function tfliteRecords({ subgraphs, operatorCodes, bufferCount }) {
  const records = [['graph.buffer_count', bufferCount]];
  for (const { index, name, inputs, outputs, operators } of subgraphs) {
    const key = compareKey('subgraphs', index);
    records.push([key + '.interface', { name, inputs, outputs }]);
    for (const operator of operators) {
      const { code, builtin, customCode, version } = operatorCodes[operator.opcodeIndex];
      records.push([
        key + compareKey('.operators', operator.index),
        { code, builtin, customCode, version, inputs: operator.inputs, outputs: operator.outputs },
      ]);
    }
  }
  return records;
}

function openvinoRecords({ layers, edges, interface: ports }) {
  return [
    ...layers.map(({ id, ...layer }) => [compareKey('graph.layers', id), layer]),
    ...edges.map(({ toLayer, toPort, fromLayer, fromPort }) => [
      compareKey('graph.connections_to', toLayer, toPort), { fromLayer, fromPort },
    ]),
    ...ports.map(({ direction, layerId, portId, ...port }) => [
      compareKey('graph.interface', direction, layerId, portId), port,
    ]),
  ];
}

function coreMlRecords(result) {
  const { description, modelType, modelTypeField, specificationVersion, isUpdatable } = result;
  const records = [['model.specification', { specificationVersion, modelType, modelTypeField, isUpdatable }]];
  if (!description) return records;
  for (const [name, scope] of coreMlInterfaces(description)) {
    const key = name == null ? 'model' : compareKey('functions', name);
    const { predictedFeatureName, predictedProbabilitiesName } = scope;
    records.push([key + '.interface', {
      predictedFeatureName, predictedProbabilitiesName,
      ...(name == null ? { defaultFunctionName: description.defaultFunctionName } : {}),
    }]);
    for (const direction of Object.keys(CORE_ML_DIRECTIONS)) {
      for (const { name: featureName, ...feature } of scope[direction] ?? []) {
        records.push([key + compareKey(`.${direction}`, featureName), feature]);
      }
    }
  }
  return records;
}

function getComparisonSections(result) {
  const { format, capabilities, metadataEntries, graph, weights } = result;
  const sections = new Map();
  if (capabilities.metadata) {
    sections.set('metadata', {
      nonempty: metadataEntries.length > 0,
      records: () => metadataEntries.map(({ key, value }) => [compareKey('metadata', key), value]),
    });
  }
  if (capabilities.tensors) {
    sections.set('tensors', { nonempty: result.tensors.length > 0, records: () => tensorRecords(result) });
  }
  if (format === 'tflite' && capabilities.graph) {
    sections.set('graph', { nonempty: true, records: () => tfliteRecords(graph) });
  }
  if (format === 'openvino' && capabilities.graph) {
    sections.set('graph', {
      nonempty: Boolean(graph.layers.length || graph.edges.length || graph.interface.length),
      records: () => openvinoRecords(graph),
    });
    sections.set('weights', {
      nonempty: weights.ranges.length > 0,
      records: () => weights.ranges.map(({ layerId, kind, offset, size }) => [
        compareKey('weights', layerId, kind), { offset, size },
      ]),
    });
  }
  if (format === 'coreml') sections.set('interface', { nonempty: true, records: () => coreMlRecords(result) });
  return sections;
}

export function canCompareReport(result) {
  if (!result) return false;
  if (result.format === 'gguf' || result.format === 'onnx') return true;
  return getComparisonSections(result).size > 0;
}

export function hasSharedComparisonEntries(left, right) {
  const rightSections = getComparisonSections(right);
  for (const [key, leftSection] of getComparisonSections(left)) {
    const rightSection = rightSections.get(key);
    if (rightSection && (leftSection.nonempty || rightSection.nonempty)) return true;
  }
  return false;
}

export function getComparisonRecords(left, right) {
  const leftSections = getComparisonSections(left);
  const rightSections = getComparisonSections(right);
  const leftRecords = [];
  const rightRecords = [];
  for (const [key, leftSection] of leftSections) {
    const rightSection = rightSections.get(key);
    if (rightSection) {
      for (const row of leftSection.records()) leftRecords.push(row);
      for (const row of rightSection.records()) rightRecords.push(row);
    }
  }
  return [collectRecords(leftRecords), collectRecords(rightRecords)];
}

export function comparableValuesEqual(left, right) {
  return canonical(left) === canonical(right);
}
