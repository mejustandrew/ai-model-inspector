export function normalizeInputPath(path) {
  if (typeof path !== 'string') {
    throw new TypeError('Expected a relative model input path.');
  }

  const normalized = path.replace(/\\/g, '/');
  const invalidSegment = normalized.split('/').some((segment) =>
    segment === '' || segment === '.' || segment === '..'
  );
  if (invalidSegment || /^[a-z]:/i.test(normalized) || normalized.includes('\0')) {
    throw new Error(`Invalid relative model input path: ${path}`);
  }
  return normalized;
}

/**
 * Files selected from a directory carry webkitRelativePath. Drop handlers can
 * supply equivalent paths with { file, path } entries. Paths are case-sensitive.
 */
export function createInputSet(files) {
  const byPath = new Map();
  for (const selection of files) {
    const file = selection.file ?? selection;
    const path = normalizeInputPath(selection.path ?? (file.webkitRelativePath || file.name));

    if (byPath.has(path)) {
      throw new Error(`Duplicate model input path: ${path}`);
    }
    byPath.set(path, Object.freeze({ path, file }));
  }

  return Object.freeze({
    entries: Object.freeze([...byPath.values()]),
    get(path) {
      return byPath.get(normalizeInputPath(path));
    },
  });
}

/** Resolve one model's artifacts using exact paths in the selected input set. */
export function createInputGroup(inputSet, primaryPath, companionPaths = []) {
  if (primaryPath === undefined && inputSet.entries.length !== 1) {
    throw new Error('Select a primary path from the model input set.');
  }
  const primary = primaryPath === undefined
    ? inputSet.entries[0]
    : inputSet.get(primaryPath);
  if (!primary) {
    throw new Error(`Model input not selected: ${primaryPath}`);
  }

  const members = new Set([primary]);
  for (const path of companionPaths) {
    const entry = inputSet.get(path);
    if (!entry) {
      throw new Error(`Model companion not selected: ${path}`);
    }
    members.add(entry);
  }

  return Object.freeze({ primary, entries: Object.freeze([...members]) });
}
