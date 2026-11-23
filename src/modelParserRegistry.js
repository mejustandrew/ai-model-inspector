import { coremlParser } from './coremlParser.js';
import { parseGguf } from './ggufParser.js';
import { mlxAndSafetensorsParser } from './mlxParser.js';
import { createInputGroup } from './modelInput.js';
import { createModelReport } from './modelReport.js';
import { numpyParser } from './numpyParser.js';
import { parseOnnx } from './onnxParser.js';
import { openvinoParser } from './openvinoParser.js';
import { tfliteParser } from './tfliteParser.js';

/**
 * Probes receive a primary entry and the selection. A match declares its
 * confidence ('signature' or 'extension') and any selected companionPaths.
 * A shared container adapter may refine its detected format in the match.
 * Probes can share small prefix reads and pass parsed metadata to their parser.
 * Parsers receive the resulting group and can look up further referenced
 * artifacts within the selection after reading the primary.
 */
export function createParserRegistry(parsers) {
  async function detect(inputSet, primaryPath) {
    const group = createInputGroup(inputSet, primaryPath);
    const matches = [];
    let prefix = new ArrayBuffer(0);
    const readPrefix = async (length) => {
      const end = Math.min(length, group.primary.file.size);
      if (prefix.byteLength < end) {
        prefix = await group.primary.file.slice(0, end).arrayBuffer();
      }
      return new DataView(prefix, 0, end);
    };
    for (const parser of parsers) {
      const match = await parser.probe(group.primary, inputSet, { readPrefix });
      if (match) {
        matches.push({ parser, match });
      }
    }

    const signatureMatches = matches.filter(({ match }) => match.confidence === 'signature');
    const candidates = signatureMatches.length ? signatureMatches : matches;
    if (candidates.length > 1) {
      const formats = candidates.map(({ parser, match }) => match.format ?? parser.format).join(', ');
      throw new Error(`Ambiguous model format for ${group.primary.path}: ${formats}`);
    }
    if (candidates.length === 0) {
      return null;
    }

    const { parser, match } = candidates[0];
    const detectedGroup = match.companionPaths?.length
      ? createInputGroup(inputSet, group.primary.path, match.companionPaths)
      : group;

    return {
      format: match.format ?? parser.format,
      confidence: match.confidence,
      group: detectedGroup,
      inspect: () => parser.parse(detectedGroup, inputSet, match.data),
    };
  }

  return {
    detect,
    async inspect(inputSet, primaryPath) {
      const detected = await detect(inputSet, primaryPath);
      if (!detected) {
        throw new Error('Unsupported model file format.');
      }
      return detected.inspect();
    },
  };
}

const ggufParser = {
  format: 'gguf',
  async probe({ file }, _inputSet, { readPrefix }) {
    if (file.size < 4) {
      return null;
    }
    const magic = await readPrefix(4);
    if (magic.getUint32(0) === 0x47475546) {
      return { confidence: 'signature' };
    }
    return null;
  },
  async parse({ primary }) {
    return createModelReport('gguf', await parseGguf(primary.file), {
      capabilities: { memory: true },
    });
  },
};

const onnxParser = {
  format: 'onnx',
  probe({ path }) {
    return path.toLowerCase().endsWith('.onnx') ? { confidence: 'extension' } : null;
  },
  async parse({ primary }) {
    const result = await parseOnnx(primary.file);
    const hasSparseInitializers = result.model.graph.sparseInitializerCount > 0;
    const warnings = hasSparseInitializers ? [{
      code: 'onnx.sparse_initializers',
      message: 'Sparse initializers were counted. Their tensors are unavailable for inspection.',
      path: primary.path,
    }] : [];

    return createModelReport('onnx', result, {
      status: hasSparseInitializers ? 'partial' : 'complete',
      warnings,
      capabilities: { memory: true, trace: true },
    });
  },
};

export const modelParserRegistry = createParserRegistry([
  ggufParser, onnxParser, mlxAndSafetensorsParser, numpyParser, openvinoParser, tfliteParser, coremlParser,
]);
