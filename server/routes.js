import fs from 'node:fs/promises';
import path from 'node:path';
import { interpolateString, mergeQueryParams } from './interpolation.js';
import { runHttpRequest } from './http-runner.js';
import { environmentToMap, ValidationError } from './storage.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, statusCode, message) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(message, 'utf8'),
  });
  res.end(message);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Request body exceeds maximum allowed size');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON request body');
  }
}

function hasContentTypeHeader(headers) {
  if (Array.isArray(headers)) {
    return headers.some(
      (h) =>
        h &&
        h.enabled !== false &&
        String(h.key ?? '').trim().toLowerCase() === 'content-type',
    );
  }
  if (headers && typeof headers === 'object') {
    return Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
  }
  return false;
}

function defaultContentTypeForMode(bodyMode) {
  switch (bodyMode) {
    case 'json':
      return 'application/json';
    case 'form':
    case 'form-urlencoded':
      return 'application/x-www-form-urlencoded';
    case 'text':
      return 'text/plain; charset=utf-8';
    default:
      return null;
  }
}

function interpolateHeaders(headersInput, vars) {
  if (Array.isArray(headersInput)) {
    return headersInput
      .filter((row) => row && row.enabled !== false)
      .map((row) => ({
        key: interpolateString(row.key ?? '', vars),
        value: interpolateString(row.value ?? '', vars),
        enabled: true,
      }));
  }

  if (headersInput && typeof headersInput === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(headersInput)) {
      out[interpolateString(k, vars)] = interpolateString(v ?? '', vars);
    }
    return out;
  }

  return [];
}

async function serveStatic(req, res, pathname, publicRoot) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed');
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  const relative = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  let targetPath = path.resolve(publicRoot, relative);

  if (targetPath !== publicRoot && !targetPath.startsWith(`${publicRoot}${path.sep}`)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  try {
    let stat = await fs.stat(targetPath);
    if (stat.isDirectory()) {
      targetPath = path.join(targetPath, 'index.html');
      stat = await fs.stat(targetPath);
    }
    if (!stat.isFile()) {
      sendText(res, 404, 'Not Found');
      return;
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const content = await fs.readFile(targetPath);

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.byteLength,
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(content);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      sendText(res, 404, 'Not Found');
      return;
    }
    throw err;
  }
}

function decodeParam(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new HttpError(400, 'Malformed URL path encoding');
  }
}

/**
 * Create the main HTTP request handler for API endpoints and static assets.
 */
export function createRouter({ storage, publicDir, requestRunner = runHttpRequest }) {
  const publicRoot = path.resolve(publicDir);

  async function handleSendRequest(req, res) {
    const payload = await readJsonBody(req);
    const method = String(payload.method || 'GET').trim().toUpperCase();
    const rawUrl = String(payload.url ?? '');

    let envVars = {};
    if (typeof payload.environment === 'string' && payload.environment.trim()) {
      const env = await storage.getEnvironment(payload.environment.trim());
      if (env) {
        envVars = environmentToMap(env);
      }
    }
    if (payload.variables && typeof payload.variables === 'object') {
      envVars = { ...envVars, ...payload.variables };
    }

    const urlWithParams = Array.isArray(payload.params)
      ? mergeQueryParams(rawUrl, payload.params)
      : rawUrl;

    const resolvedUrl = interpolateString(urlWithParams, envVars);
    const resolvedHeaders = interpolateHeaders(payload.headers, envVars);
    const bodyMode = String(payload.bodyMode ?? 'none').trim().toLowerCase();

    let resolvedBody = null;
    if (bodyMode !== 'none' && payload.body !== undefined && payload.body !== null) {
      resolvedBody =
        typeof payload.body === 'string'
          ? interpolateString(payload.body, envVars)
          : payload.body;
    }

    if (
      resolvedBody !== null &&
      resolvedBody !== '' &&
      !hasContentTypeHeader(resolvedHeaders)
    ) {
      const defaultType = defaultContentTypeForMode(bodyMode);
      if (defaultType) {
        if (Array.isArray(resolvedHeaders)) {
          resolvedHeaders.push({ key: 'Content-Type', value: defaultType, enabled: true });
        } else {
          resolvedHeaders['Content-Type'] = defaultType;
        }
      }
    }

    let response;
    try {
      response = await requestRunner({
        method,
        url: resolvedUrl,
        headers: resolvedHeaders,
        body: resolvedBody,
        ignoreUntrustedCerts: Boolean(payload.ignoreUntrustedCerts),
        timeoutMs: payload.timeoutMs,
      });
    } catch (err) {
      const isClientError =
        err.message?.startsWith('Invalid ') || err.message?.startsWith('Unsupported ');
      sendJson(res, isClientError ? 400 : 502, {
        error: err.message || 'Outbound request failed',
        code: err.code ?? (isClientError ? 'INVALID_REQUEST' : 'REQUEST_FAILED'),
        resolvedUrl,
      });
      return;
    }

    const historyEntry = await storage.appendHistory({
      method,
      url: rawUrl,
      resolvedUrl,
      status: response.status,
      statusText: response.statusText,
      durationMs: response.durationMs,
      sizeBytes: response.sizeBytes,
      snapshot: {
        method,
        url: rawUrl,
        params: Array.isArray(payload.params) ? payload.params : [],
        headers: Array.isArray(payload.headers) ? payload.headers : [],
        bodyMode: payload.bodyMode ?? 'none',
        body: payload.body ?? '',
        ignoreUntrustedCerts: Boolean(payload.ignoreUntrustedCerts),
        environment: payload.environment ?? '',
      },
    });

    sendJson(res, 200, {
      ...response,
      resolvedUrl,
      historyEntry,
    });
  }

  async function handleApi(req, res, urlObj) {
    const { pathname } = urlObj;
    const segments = pathname.split('/').filter(Boolean); // ['api', ...]
    const method = req.method;

    // POST /api/request/send
    if (pathname === '/api/request/send' && method === 'POST') {
      await handleSendRequest(req, res);
      return;
    }

    // /api/collections...
    if (segments[1] === 'collections') {
      if (segments.length === 2) {
        if (method === 'GET') {
          const collections = await storage.listCollections();
          sendJson(res, 200, { collections });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const collection = await storage.createCollection(body);
          sendJson(res, 201, { collection });
          return;
        }
      }

      if (segments.length === 3) {
        const colId = decodeParam(segments[2]);
        if (method === 'GET') {
          const collection = await storage.getCollection(colId);
          if (!collection) {
            sendJson(res, 404, { error: 'Collection not found' });
            return;
          }
          sendJson(res, 200, { collection });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const collection = await storage.updateCollection(colId, body);
          if (!collection) {
            sendJson(res, 404, { error: 'Collection not found' });
            return;
          }
          sendJson(res, 200, { collection });
          return;
        }
        if (method === 'DELETE') {
          const deleted = await storage.deleteCollection(colId);
          if (!deleted) {
            sendJson(res, 404, { error: 'Collection not found' });
            return;
          }
          sendJson(res, 200, { deleted: true });
          return;
        }
      }

      if (segments.length === 4) {
        const colId = decodeParam(segments[2]);
        if (segments[3] === 'duplicate' && method === 'POST') {
          const body = await readJsonBody(req);
          const collection = await storage.duplicateCollection(colId, body.name);
          if (!collection) {
            sendJson(res, 404, { error: 'Collection not found' });
            return;
          }
          sendJson(res, 201, { collection });
          return;
        }
        if (segments[3] === 'requests' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await storage.addRequest(colId, body);
          if (!result) {
            sendJson(res, 404, { error: 'Collection not found' });
            return;
          }
          sendJson(res, 201, result);
          return;
        }
      }

      if (segments.length === 5 && segments[3] === 'requests') {
        const colId = decodeParam(segments[2]);
        const reqId = decodeParam(segments[4]);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const result = await storage.updateRequest(colId, reqId, body);
          if (!result) {
            sendJson(res, 404, { error: 'Collection or request not found' });
            return;
          }
          sendJson(res, 200, result);
          return;
        }
        if (method === 'DELETE') {
          const result = await storage.deleteRequest(colId, reqId);
          if (!result) {
            sendJson(res, 404, { error: 'Collection or request not found' });
            return;
          }
          sendJson(res, 200, result);
          return;
        }
      }

      if (segments.length === 6 && segments[3] === 'requests' && segments[5] === 'duplicate') {
        const colId = decodeParam(segments[2]);
        const reqId = decodeParam(segments[4]);
        if (method === 'POST') {
          const result = await storage.duplicateRequest(colId, reqId);
          if (!result) {
            sendJson(res, 404, { error: 'Collection or request not found' });
            return;
          }
          sendJson(res, 201, result);
          return;
        }
      }
    }

    // /api/environments...
    if (segments[1] === 'environments') {
      if (segments.length === 2 && method === 'GET') {
        const environments = await storage.listEnvironments();
        sendJson(res, 200, { environments });
        return;
      }

      if (segments.length === 3) {
        const envName = decodeParam(segments[2]);
        if (method === 'GET') {
          const environment = await storage.getEnvironment(envName);
          if (!environment) {
            sendJson(res, 404, { error: 'Environment not found' });
            return;
          }
          sendJson(res, 200, { environment });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const vars = body.variables !== undefined ? body.variables : body;
          const environment = await storage.saveEnvironment(envName, vars);
          sendJson(res, 200, { environment });
          return;
        }
        if (method === 'DELETE') {
          const deleted = await storage.deleteEnvironment(envName);
          if (!deleted) {
            sendJson(res, 404, { error: 'Environment not found' });
            return;
          }
          sendJson(res, 200, { deleted: true });
          return;
        }
      }
    }

    // /api/history
    if (segments[1] === 'history' && segments.length === 2) {
      if (method === 'GET') {
        const limitParam = urlObj.searchParams.get('limit');
        const limit = limitParam !== null ? Number(limitParam) : undefined;
        const history = await storage.listHistory({ limit });
        sendJson(res, 200, { history });
        return;
      }
      if (method === 'DELETE') {
        await storage.clearHistory();
        sendJson(res, 200, { cleared: true });
        return;
      }
    }

    sendJson(res, 404, { error: 'API route not found' });
  }

  return async function handleRequest(req, res) {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      if (urlObj.pathname.startsWith('/api/')) {
        await handleApi(req, res, urlObj);
        return;
      }
      await serveStatic(req, res, urlObj.pathname, publicRoot);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      if (err instanceof ValidationError) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: 'Internal server error' });
    }
  };
}
