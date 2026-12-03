import { createInputGroup } from './modelInput.js';

function ggufFilenameIdentity(path) {
  const filenameStart = path.lastIndexOf('/') + 1;
  const directory = path.slice(0, filenameStart);
  const stem = path.slice(filenameStart).toLowerCase()
    .replace(/\.gguf$/, '')
    .replace(/^mmproj[-_. ]+/, '')
    .replace(/[-_. ]+(?:bf16|f16|fp16|f32|fp32|f64|q\d[\w]*|iq\d[\w]*|tq\d[\w]*)$/, '')
    .replace(/[-_. ]+mmproj$/, '')
    .replace(/[-_. ]+/g, '-');
  return stem && stem !== 'mmproj' ? directory + stem : null;
}

function dimensionsMatch(model, projector) {
  const { metadata } = model.report;
  const embeddingLength = Number(metadata[`${metadata['general.architecture']}.embedding_length`]);
  if (!embeddingLength) return true;

  return ['vision', 'audio'].every((modality) => {
    const projectionDimension = Number(projector.report.metadata[`clip.${modality}.projection_dim`]);
    return !projectionDimension || projectionDimension === embeddingLength;
  });
}

function pairGgufs(inputSet, model, projector) {
  const report = {
    ...model.report,
    projector: { path: projector.path, report: projector.report },
    status: model.report.status === 'complete' ? projector.report.status : model.report.status,
    warnings: [...model.report.warnings, ...projector.report.warnings],
  };
  return {
    ...model.candidate,
    group: createInputGroup(inputSet, model.path, [projector.path]),
    inspect: async () => report,
  };
}

export async function resolveGgufPairs(inputSet, candidates, selection, isCurrent) {
  const ggufCandidates = candidates.filter(({ format }) => format === 'gguf');
  if (!selection && ggufCandidates.length < 2) return candidates;

  const ggufs = [];
  const replacements = new Map();
  for (const candidate of ggufCandidates) {
    if (!isCurrent()) return [];
    const inspection = Promise.resolve().then(() => candidate.inspect());
    // Keep an unreadable GGUF selectable and preserve its inspection error.
    const report = await inspection.catch(() => null);
    const path = candidate.group.primary.path;
    const replacement = { ...candidate, ggufRole: report?.ggufRole, inspect: () => inspection };
    replacements.set(candidate, replacement);
    if (report) ggufs.push({ candidate: replacement, path, report, identity: ggufFilenameIdentity(path) });
  }

  if (!isCurrent()) return [];
  const models = ggufs.filter(({ report }) => report.ggufRole === 'model');
  const projectors = ggufs.filter(({ report }) => report.ggufRole === 'projector');
  if (selection) {
    const model = models.find(({ path }) => path === selection.modelPath);
    const projector = projectors.find(({ path }) => path === selection.projectorPath);
    if (!model || !projector) throw new Error('Choose a readable GGUF language model and a GGUF multimodal projector.');
    if (!dimensionsMatch(model, projector)) {
      throw new Error('The projector output dimensions do not match the language model embedding length.');
    }
    return [pairGgufs(inputSet, model, projector)];
  }

  const matches = models.flatMap((model) => projectors
    .filter((projector) => model.identity && model.identity === projector.identity && dimensionsMatch(model, projector))
    .map((projector) => ({ model, projector })));
  const pairs = new Map();
  for (const { model, projector } of matches) {
    if (matches.some((match) =>
      (match.model === model && match.projector !== projector) ||
      (match.projector === projector && match.model !== model))) continue;
    const pair = pairGgufs(inputSet, model, projector);
    pairs.set(model.path, pair);
    pairs.set(projector.path, pair);
  }

  return [...new Set(candidates.map((candidate) =>
    pairs.get(candidate.group.primary.path) ?? replacements.get(candidate) ?? candidate))];
}
