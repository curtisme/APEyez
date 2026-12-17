import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATA_DIR = path.resolve(__dirname, '../data');
const DEFAULT_MAX_HISTORY = 200;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

function validateSafeSegment(value, label) {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!str) {
    throw new ValidationError(`${label} is required`);
  }
  if (
    str === '.' ||
    str === '..' ||
    /[\\/:*?"<>|\x00]/.test(str) ||
    str.includes('..')
  ) {
    throw new ValidationError(`Invalid ${label}: "${value}"`);
  }
  return str;
}

function normalizeKvEntries(entries) {
  if (Array.isArray(entries)) {
    return entries
      .filter((row) => row && typeof row === 'object')
      .map((row) => ({
        key: row.key === undefined || row.key === null ? '' : String(row.key),
        value: row.value === undefined || row.value === null ? '' : String(row.value),
        enabled: row.enabled !== false,
      }));
  }

  if (entries && typeof entries === 'object') {
    return Object.entries(entries).map(([key, value]) => ({
      key: String(key),
      value: value === undefined || value === null ? '' : String(value),
      enabled: true,
    }));
  }

  return [];
}

function normalizeRequestItem(input = {}, existing = null) {
  const now = new Date().toISOString();
  const id = input.id
    ? validateSafeSegment(String(input.id), 'request id')
    : (existing?.id ?? randomUUID());

  const nameSource = input.name !== undefined ? input.name : existing?.name;
  const name = typeof nameSource === 'string' && nameSource.trim()
    ? nameSource.trim()
    : 'Untitled Request';

  const methodSource = input.method !== undefined ? input.method : (existing?.method ?? 'GET');
  const method = String(methodSource || 'GET').trim().toUpperCase();

  return {
    id,
    name,
    folder:
      input.folder !== undefined
        ? String(input.folder ?? '').trim()
        : (existing?.folder ?? ''),
    method,
    url: input.url !== undefined ? String(input.url ?? '') : (existing?.url ?? ''),
    params:
      input.params !== undefined
        ? normalizeKvEntries(input.params)
        : (existing?.params ?? []),
    headers:
      input.headers !== undefined
        ? normalizeKvEntries(input.headers)
        : (existing?.headers ?? []),
    bodyMode:
      input.bodyMode !== undefined
        ? String(input.bodyMode ?? 'none')
        : (existing?.bodyMode ?? 'none'),
    body:
      input.body !== undefined
        ? (input.body === null ? '' : String(input.body))
        : (existing?.body ?? ''),
    ignoreUntrustedCerts:
      input.ignoreUntrustedCerts !== undefined
        ? Boolean(input.ignoreUntrustedCerts)
        : Boolean(existing?.ignoreUntrustedCerts),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

/**
 * Convert an environment object or variables list into a plain { key: value } map
 * containing only enabled variables.
 */
export function environmentToMap(environment) {
  if (!environment) {
    return {};
  }
  const list = Array.isArray(environment) ? environment : environment.variables;
  const result = {};
  for (const entry of normalizeKvEntries(list)) {
    if (!entry.enabled) {
      continue;
    }
    const key = entry.key.trim();
    if (!key) {
      continue;
    }
    result[key] = entry.value;
  }
  return result;
}

/**
 * Create a disk-backed storage manager scoped to a workspace data directory.
 */
export function createStorage(dataDir = DEFAULT_DATA_DIR, options = {}) {
  const rootDir = path.resolve(dataDir);
  const collectionsDir = path.join(rootDir, 'collections');
  const environmentsDir = path.join(rootDir, 'environments');
  const historyFile = path.join(rootDir, 'history.json');
  const maxHistory =
    typeof options.maxHistory === 'number' && options.maxHistory > 0
      ? Math.floor(options.maxHistory)
      : DEFAULT_MAX_HISTORY;

  const writeQueues = new Map();

  function enqueueWrite(key, task) {
    const prev = writeQueues.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.catch(() => {});
    writeQueues.set(key, tail);
    tail.then(() => {
      if (writeQueues.get(key) === tail) {
        writeQueues.delete(key);
      }
    });
    return next;
  }

  async function readJsonOrNull(filePath) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return JSON.parse(content);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async function writeFileAtomically(filePath, data) {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    try {
      await fs.writeFile(tmpPath, serialized, 'utf8');
      await fs.rename(tmpPath, filePath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async function writeJsonAtomic(filePath, data) {
    return enqueueWrite(filePath, () => writeFileAtomically(filePath, data));
  }

  async function updateJsonAtomic(filePath, updater) {
    return enqueueWrite(filePath, async () => {
      const current = await readJsonOrNull(filePath);
      const outcome = await updater(current);
      if (outcome && outcome.abort) {
        return outcome.result;
      }
      await writeFileAtomically(filePath, outcome.next);
      return outcome.result;
    });
  }

  async function listJsonFiles(dirPath) {
    let entries;
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && !entry.name.startsWith('.'))
      .map((entry) => path.join(dirPath, entry.name));

    const results = await Promise.all(files.map((file) => readJsonOrNull(file)));
    return results.filter(Boolean);
  }

  async function unlinkIfExists(filePath) {
    return enqueueWrite(filePath, async () => {
      try {
        await fs.unlink(filePath);
        return true;
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return false;
        }
        throw err;
      }
    });
  }

  function collectionPath(collectionId) {
    const safeId = validateSafeSegment(collectionId, 'collection id');
    return path.join(collectionsDir, `${safeId}.json`);
  }

  function environmentPath(name) {
    const safeName = validateSafeSegment(name, 'environment name');
    return path.join(environmentsDir, `${safeName}.json`);
  }

  // --- Collections & Saved Requests ---

  async function listCollections() {
    const items = await listJsonFiles(collectionsDir);
    return items.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  async function getCollection(collectionId) {
    return readJsonOrNull(collectionPath(collectionId));
  }

  async function createCollection(input = {}) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) {
      throw new ValidationError('Collection name is required');
    }

    const id = input.id
      ? validateSafeSegment(String(input.id), 'collection id')
      : randomUUID();
    const filePath = collectionPath(id);

    return updateJsonAtomic(filePath, (existing) => {
      if (existing) {
        throw new ValidationError(`Collection "${id}" already exists`);
      }

      const now = new Date().toISOString();
      const requests = Array.isArray(input.requests)
        ? input.requests.map((req) => normalizeRequestItem(req))
        : [];

      const collection = {
        id,
        name,
        folder: input.folder ? String(input.folder).trim() : '',
        requests,
        createdAt: now,
        updatedAt: now,
      };

      return { next: collection, result: collection };
    });
  }

  async function updateCollection(collectionId, patch = {}) {
    const filePath = collectionPath(collectionId);
    return updateJsonAtomic(filePath, (existing) => {
      if (!existing) {
        return { abort: true, result: null };
      }

      const nextName =
        patch.name !== undefined ? String(patch.name).trim() : existing.name;
      if (!nextName) {
        throw new ValidationError('Collection name cannot be empty');
      }

      const updated = {
        ...existing,
        name: nextName,
        folder:
          patch.folder !== undefined
            ? String(patch.folder ?? '').trim()
            : (existing.folder ?? ''),
        requests:
          patch.requests !== undefined
            ? (Array.isArray(patch.requests)
                ? patch.requests.map((req) => normalizeRequestItem(req))
                : existing.requests)
            : existing.requests,
        updatedAt: new Date().toISOString(),
      };

      return { next: updated, result: updated };
    });
  }

  async function duplicateCollection(collectionId, newName) {
    const existing = await getCollection(collectionId);
    if (!existing) {
      return null;
    }

    const now = new Date().toISOString();
    const copyName =
      typeof newName === 'string' && newName.trim()
        ? newName.trim()
        : `${existing.name} (copy)`;

    const clonedRequests = (existing.requests ?? []).map((req) => ({
      ...structuredClone(req),
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    }));

    return createCollection({
      name: copyName,
      folder: existing.folder ?? '',
      requests: clonedRequests,
    });
  }

  async function deleteCollection(collectionId) {
    return unlinkIfExists(collectionPath(collectionId));
  }

  async function addRequest(collectionId, requestInput = {}) {
    const filePath = collectionPath(collectionId);
    return updateJsonAtomic(filePath, (collection) => {
      if (!collection) {
        return { abort: true, result: null };
      }

      const request = normalizeRequestItem(requestInput);
      const updated = {
        ...collection,
        requests: [...(collection.requests ?? []), request],
        updatedAt: new Date().toISOString(),
      };

      return { next: updated, result: { request, collection: updated } };
    });
  }

  async function updateRequest(collectionId, requestId, patch = {}) {
    const safeReqId = validateSafeSegment(requestId, 'request id');
    const filePath = collectionPath(collectionId);
    return updateJsonAtomic(filePath, (collection) => {
      if (!collection) {
        return { abort: true, result: null };
      }

      const requests = collection.requests ?? [];
      const idx = requests.findIndex((r) => r.id === safeReqId);
      if (idx === -1) {
        return { abort: true, result: null };
      }

      const updatedRequest = normalizeRequestItem(
        { ...patch, id: safeReqId },
        requests[idx],
      );
      const nextRequests = [...requests];
      nextRequests[idx] = updatedRequest;

      const updated = {
        ...collection,
        requests: nextRequests,
        updatedAt: new Date().toISOString(),
      };

      return { next: updated, result: { request: updatedRequest, collection: updated } };
    });
  }

  async function duplicateRequest(collectionId, requestId) {
    const safeReqId = validateSafeSegment(requestId, 'request id');
    const filePath = collectionPath(collectionId);
    return updateJsonAtomic(filePath, (collection) => {
      if (!collection) {
        return { abort: true, result: null };
      }

      const requests = collection.requests ?? [];
      const source = requests.find((r) => r.id === safeReqId);
      if (!source) {
        return { abort: true, result: null };
      }

      const cloned = normalizeRequestItem({
        ...structuredClone(source),
        id: undefined,
        name: `${source.name} (copy)`,
      });

      const updated = {
        ...collection,
        requests: [...requests, cloned],
        updatedAt: new Date().toISOString(),
      };

      return { next: updated, result: { request: cloned, collection: updated } };
    });
  }

  async function deleteRequest(collectionId, requestId) {
    const safeReqId = validateSafeSegment(requestId, 'request id');
    const filePath = collectionPath(collectionId);
    return updateJsonAtomic(filePath, (collection) => {
      if (!collection) {
        return { abort: true, result: null };
      }

      const requests = collection.requests ?? [];
      const nextRequests = requests.filter((r) => r.id !== safeReqId);
      if (nextRequests.length === requests.length) {
        return { abort: true, result: null };
      }

      const updated = {
        ...collection,
        requests: nextRequests,
        updatedAt: new Date().toISOString(),
      };

      return { next: updated, result: { deleted: true, collection: updated } };
    });
  }

  // --- Environments ---

  async function listEnvironments() {
    const items = await listJsonFiles(environmentsDir);
    return items.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  async function getEnvironment(name) {
    return readJsonOrNull(environmentPath(name));
  }

  async function saveEnvironment(name, variables = []) {
    const safeName = validateSafeSegment(name, 'environment name');
    const filePath = environmentPath(safeName);
    const env = {
      name: safeName,
      variables: normalizeKvEntries(variables),
      updatedAt: new Date().toISOString(),
    };

    await writeJsonAtomic(filePath, env);
    return env;
  }

  async function deleteEnvironment(name) {
    return unlinkIfExists(environmentPath(name));
  }

  // --- Request History ---

  async function listHistory({ limit } = {}) {
    const items = (await readJsonOrNull(historyFile)) ?? [];
    if (!Array.isArray(items)) {
      return [];
    }
    if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0) {
      return items.slice(0, Math.floor(limit));
    }
    return items;
  }

  async function appendHistory(entry = {}) {
    const record = {
      id: entry.id ? String(entry.id) : randomUUID(),
      timestamp: entry.timestamp ?? new Date().toISOString(),
      method: String(entry.method ?? 'GET').toUpperCase(),
      url: String(entry.url ?? ''),
      resolvedUrl: entry.resolvedUrl !== undefined ? String(entry.resolvedUrl) : String(entry.url ?? ''),
      status: typeof entry.status === 'number' ? entry.status : 0,
      statusText: String(entry.statusText ?? ''),
      durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : 0,
      sizeBytes: typeof entry.sizeBytes === 'number' ? entry.sizeBytes : 0,
      snapshot: entry.snapshot ? structuredClone(entry.snapshot) : null,
    };

    return updateJsonAtomic(historyFile, (existing) => {
      const current = Array.isArray(existing) ? existing : [];
      const next = [record, ...current].slice(0, maxHistory);
      return { next, result: record };
    });
  }

  async function clearHistory() {
    await writeJsonAtomic(historyFile, []);
  }

  return {
    rootDir,
    listCollections,
    getCollection,
    createCollection,
    updateCollection,
    duplicateCollection,
    deleteCollection,
    addRequest,
    updateRequest,
    duplicateRequest,
    deleteRequest,
    listEnvironments,
    getEnvironment,
    saveEnvironment,
    deleteEnvironment,
    listHistory,
    appendHistory,
    clearHistory,
  };
}
