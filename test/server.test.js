import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.js';
import { runHttpRequest } from '../server/http-runner.js';

function startEchoServer() {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

describe('server/index.js & server/routes.js', () => {
  let tempRoot;
  let dataDir;
  let publicDir;
  let app;
  let serverUrl;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apeyez-server-'));
    dataDir = path.join(tempRoot, 'data');
    publicDir = path.join(tempRoot, 'public');
    await fs.mkdir(path.join(publicDir, 'styles'), { recursive: true });
    await fs.writeFile(path.join(publicDir, 'index.html'), '<!doctype html><h1>APEyez</h1>', 'utf8');
    await fs.writeFile(path.join(publicDir, 'styles', 'terminal.css'), 'body{color:#e6edf3;}', 'utf8');

    app = createAppServer({ port: 0, dataDir, publicDir });
    const started = await app.start();
    serverUrl = started.url;
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('binds strictly to 127.0.0.1 and rejects non-loopback hosts', () => {
    assert.equal(app.server.address().address, '127.0.0.1');
    assert.throws(
      () => createAppServer({ host: '0.0.0.0', dataDir, publicDir }),
      /127\.0\.0\.1/,
    );
  });

  it('serves static assets with proper MIME types and blocks path traversal', async () => {
    const htmlRes = await runHttpRequest({ method: 'GET', url: `${serverUrl}/` });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers['content-type'], /text\/html/);
    assert.match(htmlRes.body, /APEyez/);

    const cssRes = await runHttpRequest({ method: 'GET', url: `${serverUrl}/styles/terminal.css` });
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers['content-type'], /text\/css/);

    const missingRes = await runHttpRequest({ method: 'GET', url: `${serverUrl}/missing.js` });
    assert.equal(missingRes.status, 404);

    const traversalRes = await runHttpRequest({
      method: 'GET',
      url: `${serverUrl}/..%2Fdata%2Fhistory.json`,
    });
    assert.equal(traversalRes.status, 403);
  });

  it('handles collections, requests, and environments API routes', async () => {
    const createColRes = await runHttpRequest({
      method: 'POST',
      url: `${serverUrl}/api/collections`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Core API' }),
    });
    assert.equal(createColRes.status, 201);
    const { collection } = JSON.parse(createColRes.body);
    assert.equal(collection.name, 'Core API');

    const addReqRes = await runHttpRequest({
      method: 'POST',
      url: `${serverUrl}/api/collections/${collection.id}/requests`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ping', method: 'GET', url: '{{base}}/ping' }),
    });
    assert.equal(addReqRes.status, 201);
    const { request } = JSON.parse(addReqRes.body);

    const dupReqRes = await runHttpRequest({
      method: 'POST',
      url: `${serverUrl}/api/collections/${collection.id}/requests/${request.id}/duplicate`,
    });
    assert.equal(dupReqRes.status, 201);

    const listColRes = await runHttpRequest({ method: 'GET', url: `${serverUrl}/api/collections` });
    assert.equal(listColRes.status, 200);
    const listed = JSON.parse(listColRes.body);
    assert.equal(listed.collections.length, 1);
    assert.equal(listed.collections[0].requests.length, 2);

    const putEnvRes = await runHttpRequest({
      method: 'PUT',
      url: `${serverUrl}/api/environments/local`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variables: [{ key: 'base', value: 'http://127.0.0.1:4000', enabled: true }],
      }),
    });
    assert.equal(putEnvRes.status, 200);

    const getEnvRes = await runHttpRequest({
      method: 'GET',
      url: `${serverUrl}/api/environments/local`,
    });
    assert.equal(getEnvRes.status, 200);
    assert.equal(JSON.parse(getEnvRes.body).environment.name, 'local');

    const badJsonRes = await runHttpRequest({
      method: 'POST',
      url: `${serverUrl}/api/collections`,
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
  });

  it('resolves env variables in /api/request/send and records history', async () => {
    const echo = await startEchoServer();
    try {
      await runHttpRequest({
        method: 'PUT',
        url: `${serverUrl}/api/environments/dev`,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          variables: [
            { key: 'target', value: echo.url, enabled: true },
            { key: 'tok', value: 'secret-42', enabled: true },
          ],
        }),
      });

      const sendRes = await runHttpRequest({
        method: 'POST',
        url: `${serverUrl}/api/request/send`,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'POST',
          url: '{{target}}/items',
          params: [{ key: 'q', value: '{{tok}}', enabled: true }],
          headers: [{ key: 'Cookie', value: 'auth={{tok}}', enabled: true }],
          bodyMode: 'json',
          body: '{"token":"{{tok}}"}',
          environment: 'dev',
        }),
      });

      assert.equal(sendRes.status, 200);
      const result = JSON.parse(sendRes.body);
      assert.equal(result.status, 200);
      assert.equal(result.resolvedUrl, `${echo.url}/items?q=secret-42`);

      const echoed = JSON.parse(result.body);
      assert.equal(echoed.method, 'POST');
      assert.equal(echoed.url, '/items?q=secret-42');
      assert.equal(echoed.headers.cookie, 'auth=secret-42');
      assert.equal(echoed.headers['content-type'], 'application/json');
      assert.equal(echoed.body, '{"token":"secret-42"}');

      const historyRes = await runHttpRequest({ method: 'GET', url: `${serverUrl}/api/history` });
      assert.equal(historyRes.status, 200);
      const { history } = JSON.parse(historyRes.body);
      assert.equal(history.length, 1);
      assert.equal(history[0].url, '{{target}}/items');
      assert.equal(history[0].resolvedUrl, `${echo.url}/items?q=secret-42`);
      assert.equal(history[0].status, 200);

      const clearRes = await runHttpRequest({ method: 'DELETE', url: `${serverUrl}/api/history` });
      assert.equal(clearRes.status, 200);
      const afterClear = await runHttpRequest({ method: 'GET', url: `${serverUrl}/api/history` });
      assert.deepEqual(JSON.parse(afterClear.body).history, []);
    } finally {
      await echo.close();
    }
  });
});
