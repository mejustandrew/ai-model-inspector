/**
 * Build a common report while retaining the parser's native fields.
 * Status describes inspection coverage. Parse failures are thrown by adapters.
 *
 * @param {string} format
 * @param {object} data Parser fields, including metadataEntries and optional tensors or graph.
 * @param {object} [inspection]
 * @param {'complete'|'partial'|'unsupported'} [inspection.status]
 * @param {{code: string, message: string, path?: string}[]} [inspection.warnings]
 * @param {Record<string, boolean>} [inspection.capabilities] Additional capabilities such as memory or trace.
 */
export function createModelReport(
  format,
  data,
  { status = 'complete', warnings = [], capabilities = {} } = {}
) {
  return {
    ...data,
    format,
    metadataEntries: data.metadataEntries ?? [],
    capabilities: {
      metadata: data.metadataEntries != null,
      tensors: data.tensors != null,
      graph: data.graph != null,
      ...capabilities,
    },
    status,
    warnings,
  };
}
