import { createInputGroup } from './modelInput.js';
import { createModelReport } from './modelReport.js';
import {
  inspectIndex, metadataEntries, readHeader, readIndex, readJson, safetensorsParser,
} from './safetensorsParser.js';

const standaloneName = 'model.safetensors';
const indexName = 'model.safetensors.index.json';
const configName = 'config.json';
const shardName = /^model-\d+-of-\d+\.safetensors$/;
const repositories = new WeakMap();

function hasMlxMarker(metadata, indexPath) {
  return metadata.some(({ key, value, path }) =>
    key === 'format' && value === 'mlx' && path !== indexPath);
}

async function readConfig(entry) {
  const { file, path } = entry;
  return readJson(await file.slice(0, file.size).arrayBuffer(), 'MLX configuration ' + path);
}

async function findWeights(inputSet, directory, primary, data) {
  const warnings = [];
  const indexEntry = inputSet.get(directory + indexName);
  if (indexEntry) {
    let index;
    try {
      index = primary === indexEntry && data?.index ? data.index : await readIndex(indexEntry);
    } catch (error) {
      warnings.push({ code: 'mlx.invalid_index', message: error.message, path: indexEntry.path });
    }
    if (index) {
      const selected = [...index.shards.keys()].filter((path) => inputSet.get(path));
      const group = createInputGroup(inputSet, indexEntry.path, selected);
      const report = await inspectIndex(group, index);
      if (!hasMlxMarker(report.metadataEntries, indexEntry.path)) {
        return { indexReport: report };
      }
      for (const { key, value, path } of report.metadataEntries) {
        if (path !== indexEntry.path && key === 'format' && value !== 'mlx') {
          warnings.push({
            code: 'mlx.conflicting_weight_format',
            message: 'A referenced shard declares the SafeTensors format ' + JSON.stringify(value) + '.',
            path,
          });
        }
      }
      return {
        paths: [indexEntry.path, ...selected],
        metadataEntries: report.metadataEntries,
        tensors: report.tensors,
        warnings: [...warnings, ...report.warnings],
      };
    }
  }

  const standalone = inputSet.get(directory + standaloneName);
  const candidates = inputSet.entries.filter(({ path }) =>
    path.startsWith(directory) && shardName.test(path.slice(directory.length)));
  if (standalone) {
    candidates.unshift(standalone);
  }
  const paths = [];
  const metadata = [];
  const tensors = [];
  for (const entry of candidates) {
    let header;
    try {
      header = entry === primary && data?.header ? data.header : await readHeader(entry.file, entry.path);
    } catch {
      continue;
    }
    if (hasMlxMarker(header.metadataEntries)) {
      paths.push(entry.path);
      for (const field of header.metadataEntries) {
        metadata.push(field);
      }
      for (const tensor of header.tensors) {
        tensors.push(tensor);
      }
      if (entry === standalone) {
        break;
      }
    }
  }
  if (!paths.length) {
    return {};
  }
  if (indexEntry) {
    paths.unshift(indexEntry.path);
  } else if (paths[0] !== standalone?.path) {
    warnings.push({
      code: 'mlx.missing_index',
      message: 'Select the SafeTensors index to verify shard coverage.',
      path: directory + indexName,
    });
  }
  return { paths, metadataEntries: metadata, tensors, warnings };
}

function findRepository(inputSet, directory, primary, data) {
  let byDirectory = repositories.get(inputSet);
  if (!byDirectory) {
    byDirectory = new Map();
    repositories.set(inputSet, byDirectory);
  }
  if (!byDirectory.has(directory)) {
    byDirectory.set(directory, findWeights(inputSet, directory, primary, data));
  }
  return byDirectory.get(directory);
}

function mlxMatch(inspection, confidence, companionPaths = []) {
  return { format: 'mlx', confidence, companionPaths, data: { mlx: inspection } };
}

export const mlxAndSafetensorsParser = {
  format: 'safetensors',
  async probe(primary, inputSet, context) {
    const { path } = primary;
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const name = path.slice(directory.length);
    const isConfig = name === configName;
    const safeTensors = await safetensorsParser.probe(primary, inputSet, context);
    const header = safeTensors?.data?.header;
    const marked = header && hasMlxMarker(header.metadataEntries);
    const configPath = directory + configName;
    const configEntry = inputSet.get(configPath);

    if (isConfig || name === indexName || ((name === standaloneName || shardName.test(name)) && marked)) {
      const weights = await findRepository(inputSet, directory, primary, safeTensors?.data);
      if (weights.paths && (isConfig || weights.paths.includes(path))) {
        return mlxMatch(
          { configEntry, configPath, weights },
          'signature',
          [...(configEntry ? [configPath] : []), ...weights.paths].filter((member) => member !== path),
        );
      }
      if (name === indexName && weights.indexReport) {
        return { ...safeTensors, data: { report: weights.indexReport } };
      }
    }
    if (marked) {
      return mlxMatch({
        configPath,
        weights: {
          ...header,
          warnings: [{ code: 'mlx.unlinked_weights', message: 'The selected MLX tensor file could not be linked to a repository.', path }],
        },
      }, 'signature');
    }
    if (isConfig && inputSet.entries.length === 1 && !safeTensors) {
      let config;
      try {
        config = await readConfig(primary);
      } catch {
        return null;
      }
      const hasModelType = typeof config.model_type === 'string' && config.model_type.trim();
      const hasArchitecture = Array.isArray(config.architectures) &&
        config.architectures.some((name) => typeof name === 'string' && name.trim());
      if (hasModelType || hasArchitecture) {
        return mlxMatch({ config, configPath }, 'extension');
      }
    }
    return safeTensors;
  },
  async parse(group, inputSet, data) {
    if (!data?.mlx) {
      return data?.report ?? safetensorsParser.parse(group, inputSet, data);
    }

    const { configEntry, configPath, weights } = data.mlx;
    let { config } = data.mlx;
    const warnings = [...(weights?.warnings ?? [])];
    if (configEntry) {
      try {
        config = await readConfig(configEntry);
      } catch (error) {
        warnings.push({ code: 'mlx.invalid_config', message: error.message, path: configPath });
      }
    } else if (!config && weights?.paths) {
      warnings.push({ code: 'mlx.missing_config', message: 'Select the repository configuration to inspect model settings.', path: configPath });
    }
    if (!weights) {
      warnings.push({
        code: 'mlx.unconfirmed',
        message: 'Configuration alone cannot confirm an MLX repository. Select its SafeTensors weights to check for MLX metadata.',
        path: configPath,
      });
    }
    return createModelReport('mlx', {
      ...(config ? { config } : {}),
      metadataEntries: [
        ...(config ? metadataEntries(config, configPath) : []),
        ...(weights?.metadataEntries ?? []),
      ],
      ...(weights ? { tensors: weights.tensors } : {}),
    }, { status: warnings.length ? 'partial' : 'complete', warnings });
  },
};
