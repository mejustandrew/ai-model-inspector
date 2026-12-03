import { resolveGgufPairs } from './ggufSelection.js';
import { createInputSet } from './modelInput.js';
import { modelParserRegistry } from './modelParserRegistry.js';

function probeOrder(path) {
  // Repository anchors can identify companions even when a shard was chosen first.
  if (/(^|\/)config\.json$/i.test(path)) return 0;
  if (/\.safetensors\.index\.json$/i.test(path)) return 1;
  if (isWeightPath(path)) return 3;
  return 2;
}

function isWeightPath(path) {
  return /\.(safetensors|bin)$/i.test(path);
}

export async function resolveModelSelection(files, {
  registry = modelParserRegistry, isCurrent = () => true, ggufPair,
} = {}) {
  const inputSet = createInputSet(files);
  const entries = [...inputSet.entries].sort((a, b) => probeOrder(a.path) - probeOrder(b.path));
  const detectedByPath = new Map();
  const claimedByPath = new Map();

  for (const { path } of entries) {
    if (!isCurrent()) return [];
    if (claimedByPath.has(path) && isWeightPath(path)) continue;
    const candidate = await registry.detect(inputSet, path);
    if (!candidate) continue;

    const members = candidate.group.entries;
    if (members.length > 1) {
      const owner = members.map((entry) => claimedByPath.get(entry.path)).find(Boolean);
      if (owner) {
        // MLX config, index and shards can independently identify the same repository.
        if (candidate.format === 'mlx' && owner.format === 'mlx' &&
            members.length === owner.group.entries.length &&
            members.every((entry) => claimedByPath.get(entry.path) === owner)) {
          continue;
        }
        const overlap = members.find((entry) => claimedByPath.get(entry.path) === owner).path;
        throw new Error(
          `Ambiguous model selection: "${owner.group.primary.path}" and "${path}" both claim "${overlap}".`
        );
      }
      for (const entry of members) {
        claimedByPath.set(entry.path, candidate);
      }
    }
    detectedByPath.set(path, candidate);
  }

  // Keep the user's selection order for independent models and omit standalone
  // detections for paths owned by another model.
  const candidates = new Set();
  for (const { path } of inputSet.entries) {
    const candidate = claimedByPath.get(path) ?? detectedByPath.get(path);
    if (candidate) candidates.add(candidate);
  }
  return resolveGgufPairs(inputSet, [...candidates], ggufPair, isCurrent);
}

async function appendDroppedEntry(entry, prefix, files, isCurrent) {
  const path = prefix + entry.name;
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    files.push({ file, path });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    while (isCurrent()) {
      const children = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!children.length) break;
      for (const child of children) {
        if (!isCurrent()) return;
        await appendDroppedEntry(child, path + '/', files, isCurrent);
      }
    }
  }
}

export async function readDroppedFiles(transfer, isCurrent = () => true) {
  // DataTransfer entries and files are only available during the drop event.
  const items = Array.from(transfer.items ?? []).filter((item) => item.kind === 'file');
  if (!items.length) return Array.from(transfer.files ?? []);

  const sources = items.map((item) => item.getAsEntry?.() ?? item.webkitGetAsEntry?.() ?? item.getAsFile?.())
    .filter(Boolean);
  if (!sources.length) return Array.from(transfer.files ?? []);

  const files = [];
  for (const source of sources) {
    if (!isCurrent()) return [];
    if (source.isFile || source.isDirectory) {
      await appendDroppedEntry(source, '', files, isCurrent);
    } else {
      files.push(source);
    }
  }
  return files;
}
