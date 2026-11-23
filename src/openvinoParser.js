import { createModelReport } from './modelReport.js';

const FORMAT = 'openvino';
const XML_ERROR_NAMESPACES = [
  'http://www.mozilla.org/newlayout/xml/parsererror.xml',
  'http://www.w3.org/1999/xhtml',
];

function elements(parent, name) {
  return parent ? Array.from(parent.children).filter((element) =>
    element.namespaceURI === null && element.tagName === name
  ) : [];
}

function child(parent, name) {
  const matches = elements(parent, name);
  if (matches.length > 1) {
    throw new Error(`OpenVINO IR contains more than one ${name} section in ${parent.tagName}.`);
  }
  return matches[0];
}

function decodeXml(bytes, fatal) {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = 'utf-16le';
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = 'utf-16be';
  }
  return new TextDecoder(encoding, { fatal }).decode(bytes);
}

function scanMarkup(xml) {
  const delimiters = { '<!--': '-->', '<![CDATA[': ']]>', '<?': '?>' };
  let hasNet = false;
  let hasDeclaration = false;
  let protectedUntil = 0;
  for (const match of xml.matchAll(/<!--|<!\[CDATA\[|<\?|<!DOCTYPE|<!ENTITY|<net(?=[\t\n\r />])/g)) {
    const { 0: marker, index } = match;
    if (index < protectedUntil) {
      continue;
    }
    if (marker === '<net') {
      hasNet = true;
      continue;
    }
    const endMarker = delimiters[marker];
    if (!endMarker) {
      hasDeclaration = true;
      continue;
    }
    const end = xml.indexOf(endMarker, index + marker.length);
    if (end < 0) {
      // The XML parser will reject this unterminated comment, CDATA or instruction.
      break;
    }
    protectedUntil = end + endMarker.length;
  }
  return { hasNet, hasDeclaration };
}

function unsignedInteger(value) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function dimension(value) {
  return unsignedInteger(value) ?? (value === '-1' ? -1 : value);
}

function readPorts(layer, direction, data) {
  const ids = new Set();
  return elements(child(layer, direction), 'port').map((port) => {
    const id = unsignedInteger(port.getAttribute('id'));
    if (id === null || ids.has(id)) {
      throw new Error(`Invalid or duplicate ${direction} port ID in OpenVINO layer ${layer.getAttribute('id')}.`);
    }
    ids.add(id);
    const dims = elements(port, 'dim');
    const declaredShape = data?.getAttribute('shape')?.trim();
    let shape = dims.length ? dims.map((dim) => dimension(dim.textContent.trim())) : null;
    if (declaredShape != null) {
      shape = declaredShape === '' ? [] : declaredShape.split(',').map((dim) => dimension(dim.trim()));
    }
    return {
      id,
      shape,
      dtype: port.getAttribute('precision') ?? data?.getAttribute('element_type') ?? layer.getAttribute('precision'),
      names: (port.getAttribute('names') ?? '').split(/(?<!\\),/).filter(Boolean).map((name) => name.replaceAll('\\,', ',')),
    };
  });
}

function readGraph(net, warn) {
  const layersElement = child(net, 'layers');
  if (!layersElement) {
    throw new Error('OpenVINO IR is missing its layers section.');
  }

  const layers = [];
  const layerIds = new Set();
  const inputPorts = new Map();
  const outputPorts = new Map();
  const ranges = [];
  const inputs = [];
  const outputs = [];
  let hasNestedGraphs = false;
  for (const layer of elements(layersElement, 'layer')) {
    const id = unsignedInteger(layer.getAttribute('id'));
    const type = layer.getAttribute('type');
    if (id === null || layerIds.has(id) || !type) {
      throw new Error('OpenVINO IR contains an invalid layer ID, duplicate layer ID, or missing layer type.');
    }
    const name = layer.getAttribute('name') ?? '';
    const version = layer.getAttribute('version');
    const data = child(layer, 'data');
    const node = {
      id, type, name, version,
      inputs: readPorts(layer, 'input'),
      outputs: readPorts(layer, 'output', type === 'Parameter' || type === 'Const' ? data : undefined),
    };
    layers.push(node);
    layerIds.add(id);
    for (const port of node.inputs) {
      inputPorts.set(`${id}:${port.id}`, port);
      if (type === 'Result') {
        outputs.push(interfacePort('Output', node, port));
      }
    }
    for (const port of node.outputs) {
      outputPorts.set(`${id}:${port.id}`, port);
      if (type === 'Parameter' || type === 'Input') {
        inputs.push(interfacePort('Input', node, port));
      }
    }

    if (type === 'Const') {
      ranges.push({ layerId: id, kind: 'Const', offset: data?.getAttribute('offset'), size: data?.getAttribute('size') });
    }
    for (const blob of child(layer, 'blobs')?.children ?? []) {
      ranges.push({ layerId: id, kind: blob.tagName, offset: blob.getAttribute('offset'), size: blob.getAttribute('size') });
    }
    if (layer.getElementsByTagName('layers').length > 0) {
      hasNestedGraphs = true;
    }
  }

  const edgesElement = child(net, 'edges');
  if (!edgesElement && inputPorts.size) {
    warn('missing_edges', 'The IR has input ports but no edges section.');
  }
  const edges = elements(edgesElement, 'edge').map((edge) => ({
    fromLayer: unsignedInteger(edge.getAttribute('from-layer')),
    fromPort: unsignedInteger(edge.getAttribute('from-port')),
    toLayer: unsignedInteger(edge.getAttribute('to-layer')),
    toPort: unsignedInteger(edge.getAttribute('to-port')),
  }));
  const edgesByTarget = new Map();
  for (const edge of edges) {
    const from = outputPorts.get(`${edge.fromLayer}:${edge.fromPort}`);
    const key = `${edge.toLayer}:${edge.toPort}`;
    if (!from || !inputPorts.has(key)) {
      warn('invalid_edge', `An edge references an undeclared output or input port (${edge.fromLayer}:${edge.fromPort} to ${edge.toLayer}:${edge.toPort}).`);
      continue;
    }
    if (edgesByTarget.has(key)) {
      warn('invalid_edge', `Input port ${key} has more than one incoming edge.`);
      edgesByTarget.set(key, null);
    } else {
      edgesByTarget.set(key, from);
    }
  }

  if (hasNestedGraphs) {
    warn('nested_graphs', 'This report covers the top-level layers and weight ranges. Nested graphs are skipped.');
  }
  return {
    graph: {
      name: net.getAttribute('name'),
      layers,
      edges,
      interface: [...inputs, ...outputs.map((port) => {
        const source = edgesByTarget.get(`${port.layerId}:${port.portId}`);
        if (!source) {
          return port;
        }
        const names = port.names.length ? port.names : source.names;
        return { ...port, shape: port.shape ?? source.shape, dtype: port.dtype ?? source.dtype, names, name: names[0] ?? port.name };
      })],
    },
    ranges,
  };
}

function interfacePort(direction, layer, { id, names, shape, dtype }) {
  return { direction, layerId: layer.id, portId: id, name: names[0] ?? layer.name, names, shape, dtype };
}

function inspectRanges(declarations, weights, warn) {
  return declarations.map(({ layerId, kind, offset: rawOffset, size: rawSize }) => {
    const offset = unsignedInteger(rawOffset);
    const size = unsignedInteger(rawSize);
    const end = offset + size;
    let status = 'unverified';
    if (offset === null || size === null || !Number.isSafeInteger(end)) {
      status = 'invalid';
      warn('invalid_weight_range', `Layer ${layerId} has an invalid ${kind} weight offset or size.`);
    } else if (weights) {
      const fits = end <= weights.file.size;
      status = fits ? 'validated' : 'out_of_bounds';
      if (!fits) {
        warn('weight_range_out_of_bounds', `Layer ${layerId} declares a ${kind} weight range beyond the BIN size.`, weights.path);
      }
    }
    return { layerId, kind, offset, size, status };
  });
}

export const openvinoParser = {
  format: FORMAT,
  async probe({ file, path }, inputSet, { readPrefix }) {
    const namedXml = path.toLowerCase().endsWith('.xml');
    if (!namedXml) {
      const firstBytes = await readPrefix(4);
      const first = decodeXml(new Uint8Array(firstBytes.buffer, firstBytes.byteOffset, firstBytes.byteLength), false).trimStart();
      if (!firstBytes.byteLength || (first && !first.startsWith('<'))) {
        return null;
      }
      const prefix = await readPrefix(256);
      const start = decodeXml(new Uint8Array(prefix.buffer, prefix.byteOffset, prefix.byteLength), false);
      if (!/^\s*<(?:\?xml[\t\n\r ]|!--|!DOCTYPE|net(?=[\t\n\r />]))/.test(start)) {
        return null;
      }
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let xml;
    try {
      xml = decodeXml(bytes, true);
    } catch (error) {
      if (error instanceof TypeError) {
        return namedXml && scanMarkup(decodeXml(bytes, false)).hasNet
          ? { confidence: 'extension', data: { error: 'Unsupported or invalid model XML encoding.' } }
          : null;
      }
      throw error;
    }
    const { hasNet, hasDeclaration } = scanMarkup(xml);
    if (!hasNet) {
      return null;
    }
    if (hasDeclaration) {
      return { confidence: namedXml ? 'extension' : 'signature', data: { error: 'XML DTD and entity declarations are prohibited.' } };
    }
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    const net = document.documentElement;
    if (XML_ERROR_NAMESPACES.some((namespace) => document.getElementsByTagNameNS(namespace, 'parsererror').length)) {
      return namedXml ? { confidence: 'extension', data: { error: 'Malformed model XML.' } } : null;
    }
    if (net?.tagName !== 'net' || net.namespaceURI !== null || !net.hasAttribute('version')) {
      return null;
    }
    const suffix = path.lastIndexOf('.');
    const stem = suffix > path.lastIndexOf('/') + 1 ? path.slice(0, suffix) : path;
    const weightsPath = `${stem}.bin`;
    const weights = weightsPath === path ? null : inputSet.get(weightsPath);
    return {
      confidence: 'signature',
      companionPaths: weights ? [weights.path] : [],
      data: { net, weightsPath },
    };
  },

  parse({ primary, entries }, _inputSet, { net, weightsPath, error }) {
    if (error) {
      throw new Error(error);
    }
    const warnings = [];
    const warn = (code, message, path = primary.path) => warnings.push({ code: `${FORMAT}.${code}`, message, path });
    const version = net.getAttribute('version');
    if (version !== '10' && version !== '11') {
      warn('unsupported_version', `IR version ${version} may use layer, interface, or weight declarations outside the supported IR 10 and 11 structures.`);
    }
    const weights = entries.find((entry) => entry !== primary && entry.path === weightsPath);
    if (!weights) {
      warn('missing_weights', 'Select the matching BIN to verify declared weight ranges.', weightsPath);
    }
    const { graph, ranges } = readGraph(net, warn);
    return createModelReport(FORMAT, {
      graph,
      metadataEntries: [
        { key: 'openvino.version', value: version, path: primary.path },
        ...(graph.name === null ? [] : [{ key: 'openvino.name', value: graph.name, path: primary.path }]),
      ],
      weights: {
        path: weightsPath,
        byteLength: weights?.file.size ?? null,
        ranges: inspectRanges(ranges, weights, warn),
      },
    }, { status: warnings.length ? 'partial' : 'complete', warnings });
  },
};
