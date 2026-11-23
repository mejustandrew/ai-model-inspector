import { createModelReport } from './modelReport.js';
import { hasNpyMagic, readNpyHeader, UnsupportedNpyError } from './npyHeader.js';
import { blobReader, hasZipMarker, openNpzMember, readNpzDirectory, UnsupportedZipError } from './npzArchive.js';

function objectWarning(path) {
  return {
    code: 'numpy.object_array',
    message: 'The array metadata is available. Its pickled object data is unsupported.',
    path,
  };
}

function unsupportedReport(format, message, path) {
  return createModelReport(format, {}, {
    status: 'unsupported',
    warnings: [{ code: `${format}.unsupported`, message, path }],
  });
}

async function inspectNpy({ file, path }) {
  let header;
  try {
    header = await readNpyHeader(blobReader(file, 0, file.size), file.size);
  } catch (error) {
    if (error instanceof UnsupportedNpyError) {
      return unsupportedReport('npy', error.message, path);
    }
    throw error;
  }
  const warnings = header.byteLength === null ? [objectWarning(path)] : [];
  return createModelReport('npy', {
    tensors: [{ name: path.slice(path.lastIndexOf('/') + 1), path, ...header }],
    metadataEntries: [{ key: 'npy.version', value: header.version, path }],
  }, {
    status: warnings.length ? 'partial' : 'complete',
    warnings,
  });
}

async function inspectNpz({ file, path }, detectedDirectory) {
  let directory = detectedDirectory;
  try {
    directory ??= await readNpzDirectory(file);
  } catch (error) {
    if (error instanceof UnsupportedZipError) {
      return unsupportedReport('npz', error.message, path);
    }
    throw error;
  }

  const { members, directoryStart } = directory;
  const counts = new Map();
  for (const { name, issue } of members) {
    if (!issue) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const warnings = [];
  const tensors = [];
  for (const member of members) {
    const { name, issue, size } = member;
    if (issue) {
      warnings.push({ code: 'npz.invalid_member_name', message: issue, path });
      continue;
    }
    if (counts.get(name) > 1) {
      warnings.push({ code: 'npz.duplicate_member', message: 'The ZIP member name is duplicated.', path: name });
      continue;
    }
    if (!name.toLowerCase().endsWith('.npy')) {
      warnings.push({ code: 'npz.unsupported_member', message: 'The ZIP member is not an NPY array.', path: name });
      continue;
    }

    try {
      const read = await openNpzMember(file, member, directoryStart);
      const header = await readNpyHeader(read, size);
      tensors.push({ name: name.slice(0, -4), path: name, ...header });
      if (header.byteLength === null) {
        warnings.push(objectWarning(name));
      }
    } catch (error) {
      const unsupported = error instanceof UnsupportedZipError || error instanceof UnsupportedNpyError;
      warnings.push({
        code: unsupported ? 'npz.unsupported_member' : 'npz.invalid_member',
        message: error.message,
        path: name,
      });
    }
  }

  let status = 'complete';
  if (warnings.length) {
    status = tensors.length ? 'partial' : 'unsupported';
  }
  return createModelReport('npz', {
    ...(status === 'unsupported' ? {} : { tensors }),
    metadataEntries: [{ key: 'npz.member_count', value: members.length, path }],
  }, { status, warnings });
}

export const numpyParser = {
  format: 'npy',
  async probe({ file, path }, _inputSet, { readPrefix }) {
    const lowerPath = path.toLowerCase();
    if (file.size >= 4) {
      const prefix = await readPrefix(4);
      if (prefix.getUint32(0) === 0x934e554d && file.size >= 6 && hasNpyMagic(await readPrefix(6))) {
        return { format: 'npy', confidence: 'signature', data: { format: 'npy' } };
      }
      if (hasZipMarker(prefix)) {
        if (lowerPath.endsWith('.npz')) {
          return { format: 'npz', confidence: 'signature', data: { format: 'npz' } };
        }
        try {
          const directory = await readNpzDirectory(file);
          const files = directory.members.filter(({ name }) => !name?.endsWith('/'));
          if (files.length && files.every(({ name, issue }) => !issue && name.toLowerCase().endsWith('.npy'))) {
            return { format: 'npz', confidence: 'signature', data: { format: 'npz', directory } };
          }
        } catch {
          // A ZIP signature alone does not identify a NumPy archive.
        }
      }
    }
    const format = lowerPath.slice(lowerPath.lastIndexOf('.') + 1);
    if (lowerPath.endsWith('.npy') || lowerPath.endsWith('.npz')) {
      return { format, confidence: 'extension', data: { format } };
    }
    return null;
  },
  parse({ primary }, _inputSet, { format, directory }) {
    return format === 'npz' ? inspectNpz(primary, directory) : inspectNpy(primary);
  },
};
