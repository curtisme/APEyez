import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { generateKeyPairSync, sign } from 'node:crypto';
import { runHttpRequest, normalizeRequestHeaders } from '../server/http-runner.js';

function derLength(length) {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  if (length < 0x100) {
    return Buffer.from([0x81, length]);
  }
  return Buffer.from([0x82, (length >> 8) & 0xff, length & 0xff]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

/**
 * Build a minimal self-signed X.509 certificate in pure Node.js (no openssl binary needed).
 */
function createSelfSignedCert(commonName = '127.0.0.1') {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });

  // sha256WithRSAEncryption (OID 1.2.840.113549.1.1.11) + NULL
  const sha256RsaAlg = derSeq(
    Buffer.from('06092a864886f70d01010b', 'hex'),
    Buffer.from('0500', 'hex'),
  );
  // commonName (OID 2.5.4.3)
  const name = derSeq(
    derSet(
      derSeq(
        Buffer.from('0603550403', 'hex'),
        derTag(0x0c, Buffer.from(commonName, 'utf8')),
      ),
    ),
  );
  const validity = derSeq(
    derTag(0x17, Buffer.from('200101000000Z', 'ascii')),
    derTag(0x17, Buffer.from('491231235959Z', 'ascii')),
  );
  const serial = derTag(0x02, Buffer.from([0x01]));
  const tbs = derSeq(serial, sha256RsaAlg, name, validity, name, spkiDer);

  const signature = sign('sha256', tbs, privateKey);
  const bitStringSig = derTag(0x03, Buffer.concat([Buffer.from([0x00]), signature]));
  const certDer = derSeq(tbs, sha256RsaAlg, bitStringSig);

  const cert = [
    '-----BEGIN CERTIFICATE-----',
    ...certDer.toString('base64').match(/.{1,64}/g),
    '-----END CERTIFICATE-----',
    '',
  ].join('\n');

  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return { cert, key };
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

describe('normalizeRequestHeaders', () => {
  it('filters disabled KV rows and combines multiple Cookie entries', () => {
    const headers = normalizeRequestHeaders([
      { key: 'Content-Type', value: 'application/json', enabled: true },
      { key: 'X-Skip', value: 'nope', enabled: false },
      { key: 'Cookie', value: 'a=1', enabled: true },
      { key: 'cookie', value: 'b=2', enabled: true },
      { key: '   ', value: 'blank', enabled: true },
    ]);

    assert.deepEqual(headers, {
      'Content-Type': 'application/json',
      Cookie: 'a=1; b=2',
    });
  });
});

describe('runHttpRequest over HTTP', () => {
  let server;
  let baseUrl;
  const activeTimers = new Set();

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');

        if (req.url === '/slow') {
          const timer = setTimeout(() => {
            activeTimers.delete(timer);
            if (!res.writableEnded) {
              res.writeHead(200, { 'Content-Type': 'text/plain' });
              res.end('finally');
            }
          }, 300);
          activeTimers.add(timer);
          res.on('close', () => {
            clearTimeout(timer);
            activeTimers.delete(timer);
          });
          return;
        }

        if (req.url === '/delayed-metrics') {
          const timer = setTimeout(() => {
            activeTimers.delete(timer);
            const payload = 'APEyez 🚀 café';
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(payload);
          }, 25);
          activeTimers.add(timer);
          res.on('close', () => {
            clearTimeout(timer);
            activeTimers.delete(timer);
          });
          return;
        }

        if (req.method === 'HEAD') {
          res.writeHead(204, { 'X-Method': 'HEAD' });
          res.end();
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Echo-Server': 'apeyez-test',
        });
        res.end(
          JSON.stringify({
            method: req.method,
            url: req.url,
            headers: req.headers,
            body,
          }),
        );
      });
    });

    const port = await listenServer(server);
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    for (const timer of activeTimers) {
      clearTimeout(timer);
    }
    activeTimers.clear();
    await closeServer(server);
  });

  it('supports GET, POST, PUT, PATCH, DELETE, HEAD, and OPTIONS methods with body echo', async () => {
    const methodsWithEcho = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

    for (const method of methodsWithEcho) {
      const payload = method === 'GET' || method === 'OPTIONS' ? '' : JSON.stringify({ method });
      const res = await runHttpRequest({
        method: method.toLowerCase(),
        url: `${baseUrl}/echo/${method}`,
        headers: payload ? { 'Content-Type': 'application/json' } : {},
        body: payload,
      });

      assert.equal(res.status, 200);
      assert.equal(res.headers['x-echo-server'], 'apeyez-test');
      const parsed = JSON.parse(res.body);
      assert.equal(parsed.method, method);
      assert.equal(parsed.url, `/echo/${method}`);
      assert.equal(parsed.body, payload);
    }

    const headRes = await runHttpRequest({
      method: 'HEAD',
      url: `${baseUrl}/head-check`,
    });
    assert.equal(headRes.status, 204);
    assert.equal(headRes.headers['x-method'], 'HEAD');
    assert.equal(headRes.body, '');
    assert.equal(headRes.sizeBytes, 0);
  });

  it('passes explicit Cookie headers untouched without injecting a hidden cookie jar', async () => {
    const withCookie = await runHttpRequest({
      method: 'GET',
      url: `${baseUrl}/cookies`,
      headers: [
        { key: 'Cookie', value: 'session=abc123; theme=dark', enabled: true },
        { key: 'X-Custom', value: 'enabled-val', enabled: true },
        { key: 'X-Disabled', value: 'should-not-send', enabled: false },
      ],
    });

    const parsedWith = JSON.parse(withCookie.body);
    assert.equal(parsedWith.headers.cookie, 'session=abc123; theme=dark');
    assert.equal(parsedWith.headers['x-custom'], 'enabled-val');
    assert.equal(parsedWith.headers['x-disabled'], undefined);

    const withoutCookie = await runHttpRequest({
      method: 'GET',
      url: `${baseUrl}/no-cookies`,
    });
    const parsedWithout = JSON.parse(withoutCookie.body);
    assert.equal(parsedWithout.headers.cookie, undefined);
  });

  it('accurately measures durationMs and UTF-8 byte sizeBytes', async () => {
    const res = await runHttpRequest({
      method: 'GET',
      url: `${baseUrl}/delayed-metrics`,
    });

    assert.equal(res.status, 200);
    assert.equal(res.body, 'APEyez 🚀 café');
    assert.equal(res.sizeBytes, Buffer.byteLength('APEyez 🚀 café', 'utf8'));
    assert.ok(res.sizeBytes > res.body.length);
    assert.equal(typeof res.durationMs, 'number');
    assert.ok(res.durationMs >= 15, `expected durationMs >= 15, got ${res.durationMs}`);
  });

  it('enforces request timeouts and rejects invalid URLs/protocols', async () => {
    await assert.rejects(
      () =>
        runHttpRequest({
          method: 'GET',
          url: `${baseUrl}/slow`,
          timeoutMs: 45,
        }),
      (err) => err.code === 'ETIMEDOUT',
    );

    await assert.rejects(() =>
      runHttpRequest({
        method: 'GET',
        url: 'not-a-valid-url',
      }),
    );

    await assert.rejects(() =>
      runHttpRequest({
        method: 'GET',
        url: 'ftp://127.0.0.1/file',
      }),
    );
  });
});

describe('runHttpRequest over HTTPS with self-signed certificate', () => {
  let httpsServer;
  let httpsUrl;

  before(async () => {
    const { cert, key } = createSelfSignedCert('127.0.0.1');
    httpsServer = https.createServer({ key, cert }, (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            secure: true,
            cookie: req.headers.cookie ?? null,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      });
    });

    const port = await listenServer(httpsServer);
    httpsUrl = `https://127.0.0.1:${port}/secure`;
  });

  after(async () => {
    await closeServer(httpsServer);
  });

  it('rejects self-signed certificates when ignoreUntrustedCerts is false or omitted', async () => {
    await assert.rejects(() =>
      runHttpRequest({
        method: 'GET',
        url: httpsUrl,
      }),
    );

    await assert.rejects(() =>
      runHttpRequest({
        method: 'GET',
        url: httpsUrl,
        ignoreUntrustedCerts: false,
      }),
    );
  });

  it('succeeds against self-signed certificates when ignoreUntrustedCerts is true', async () => {
    const res = await runHttpRequest({
      method: 'POST',
      url: httpsUrl,
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'tls_test=ok',
      },
      body: JSON.stringify({ hello: 'tls' }),
      ignoreUntrustedCerts: true,
    });

    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body);
    assert.deepEqual(parsed, {
      secure: true,
      cookie: 'tls_test=ok',
      body: '{"hello":"tls"}',
    });
  });
});
