import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStorage, environmentToMap, ValidationError } from '../server/storage.js';

describe('storage', () => {
  let tempDir;
  let storage;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apeyez-storage-'));
    storage = createStorage(tempDir, { maxHistory: 5 });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('returns empty arrays and null cleanly before any data is written', async () => {
    assert.deepEqual(await storage.listCollections(), []);
    assert.equal(await storage.getCollection('missing-id'), null);
    assert.deepEqual(await storage.listEnvironments(), []);
    assert.equal(await storage.getEnvironment('local'), null);
    assert.deepEqual(await storage.listHistory(), []);
  });

  it('supports full collection CRUD and duplication without shared references', async () => {
    const colA = await storage.createCollection({
      name: 'Users API',
      folder: 'core',
      requests: [
        {
          name: 'List Users',
          method: 'get',
          url: '{{baseUrl}}/users',
          headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
        },
      ],
    });

    const colB = await storage.createCollection({ name: 'Auth API' });

    const listed = await storage.listCollections();
    assert.deepEqual(
      listed.map((c) => c.name),
      ['Auth API', 'Users API'],
    );

    const fetched = await storage.getCollection(colA.id);
    assert.equal(fetched.name, 'Users API');
    assert.equal(fetched.folder, 'core');
    assert.equal(fetched.requests.length, 1);
    assert.equal(fetched.requests[0].method, 'GET');

    const updated = await storage.updateCollection(colA.id, { name: 'Users v2' });
    assert.equal(updated.name, 'Users v2');

    const duplicated = await storage.duplicateCollection(colA.id);
    assert.equal(duplicated.name, 'Users v2 (copy)');
    assert.notEqual(duplicated.id, colA.id);
    assert.equal(duplicated.requests.length, 1);
    assert.notEqual(duplicated.requests[0].id, colA.requests[0].id);

    assert.equal(await storage.deleteCollection(colB.id), true);
    assert.equal(await storage.deleteCollection(colB.id), false);
    assert.equal(await storage.getCollection(colB.id), null);
  });

  it('supports request CRUD within a collection and rejects invalid IDs', async () => {
    const col = await storage.createCollection({ name: 'Orders' });

    const added = await storage.addRequest(col.id, {
      name: 'Create Order',
      method: 'POST',
      url: '{{baseUrl}}/orders',
      bodyMode: 'json',
      body: '{"item":"book"}',
      ignoreUntrustedCerts: true,
    });
    assert.equal(added.request.name, 'Create Order');
    assert.equal(added.request.ignoreUntrustedCerts, true);

    const updated = await storage.updateRequest(col.id, added.request.id, {
      name: 'Create Order v2',
      method: 'PUT',
    });
    assert.equal(updated.request.name, 'Create Order v2');
    assert.equal(updated.request.method, 'PUT');

    const duplicated = await storage.duplicateRequest(col.id, added.request.id);
    assert.equal(duplicated.request.name, 'Create Order v2 (copy)');
    assert.notEqual(duplicated.request.id, added.request.id);
    assert.equal(duplicated.collection.requests.length, 2);

    const deleted = await storage.deleteRequest(col.id, added.request.id);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.collection.requests.length, 1);

    await assert.rejects(() => storage.createCollection({ name: '   ' }), ValidationError);
    await assert.rejects(() => storage.getCollection('../outside'), ValidationError);
    await assert.rejects(() => storage.saveEnvironment('bad/name', []), ValidationError);
  });

  it('supports environment CRUD and environmentToMap filtering', async () => {
    const savedLocal = await storage.saveEnvironment('local', [
      { key: 'host', value: '127.0.0.1', enabled: true },
      { key: 'port', value: '3000', enabled: true },
      { key: 'secret', value: 'disabled', enabled: false },
    ]);
    assert.equal(savedLocal.name, 'local');
    assert.deepEqual(environmentToMap(savedLocal), {
      host: '127.0.0.1',
      port: '3000',
    });

    await storage.saveEnvironment('staging', {
      host: 'staging.local',
      token: 'abc',
    });

    const envs = await storage.listEnvironments();
    assert.deepEqual(
      envs.map((e) => e.name),
      ['local', 'staging'],
    );

    const staging = await storage.getEnvironment('staging');
    assert.deepEqual(environmentToMap(staging), {
      host: 'staging.local',
      token: 'abc',
    });

    assert.equal(await storage.deleteEnvironment('local'), true);
    assert.equal(await storage.deleteEnvironment('local'), false);
  });

  it('records history newest-first, handles concurrent appends, caps size, and clears cleanly', async () => {
    await Promise.all([
      storage.appendHistory({ method: 'GET', url: 'http://127.0.0.1/1', status: 200, durationMs: 5, sizeBytes: 10 }),
      storage.appendHistory({ method: 'POST', url: 'http://127.0.0.1/2', status: 201, durationMs: 8, sizeBytes: 20 }),
      storage.appendHistory({ method: 'PUT', url: 'http://127.0.0.1/3', status: 200, durationMs: 4, sizeBytes: 15 }),
    ]);

    const initial = await storage.listHistory();
    assert.equal(initial.length, 3);
    assert.equal(initial[0].url, 'http://127.0.0.1/3');

    for (let i = 4; i <= 7; i += 1) {
      await storage.appendHistory({
        method: 'GET',
        url: `http://127.0.0.1/${i}`,
        status: 200,
        durationMs: 2,
        sizeBytes: i,
      });
    }

    const capped = await storage.listHistory();
    assert.equal(capped.length, 5);
    assert.equal(capped[0].url, 'http://127.0.0.1/7');
    assert.equal(capped[4].url, 'http://127.0.0.1/3');

    const limited = await storage.listHistory({ limit: 2 });
    assert.equal(limited.length, 2);

    await storage.clearHistory();
    assert.deepEqual(await storage.listHistory(), []);

    // Verify no leftover atomic temp files remain
    const colFiles = await fs.readdir(tempDir);
    assert.equal(
      colFiles.some((name) => name.endsWith('.tmp')),
      false,
    );
  });
});
