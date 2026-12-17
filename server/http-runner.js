import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';

const DEFAULT_TIMEOUT_MS = 30_000;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Normalize headers from either a plain object or an array of { key, value, enabled } rows.
 * Cookies are only sent when explicitly provided in headers (no hidden cookie jar).
 */
export function normalizeRequestHeaders(headersInput) {
  const normalized = {};
  if (!headersInput) {
    return normalized;
  }

  const assignHeader = (rawKey, rawValue) => {
    const key = rawKey === undefined || rawKey === null ? '' : String(rawKey).trim();
    if (!key) {
      return;
    }
    const value = rawValue === undefined || rawValue === null ? '' : String(rawValue);
    const existingKey = Object.keys(normalized).find((k) => k.toLowerCase() === key.toLowerCase());

    if (existingKey && key.toLowerCase() === 'cookie') {
      normalized[existingKey] = normalized[existingKey]
        ? `${normalized[existingKey]}; ${value}`
        : value;
      return;
    }

    if (existingKey && existingKey !== key) {
      delete normalized[existingKey];
    }
    normalized[key] = value;
  };

  if (Array.isArray(headersInput)) {
    for (const row of headersInput) {
      if (!row || row.enabled === false) {
        continue;
      }
      assignHeader(row.key, row.value);
    }
    return normalized;
  }

  if (typeof headersInput === 'object') {
    for (const [key, value] of Object.entries(headersInput)) {
      if (Array.isArray(value)) {
        const joined = value.map((item) => String(item ?? '')).join(', ');
        assignHeader(key, joined);
      } else {
        assignHeader(key, value);
      }
    }
  }

  return normalized;
}

function hasHeader(headers, name) {
  const target = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === target);
}

function serializeBody(body) {
  if (body === undefined || body === null || body === '') {
    return null;
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8');
  }
  if (typeof body === 'object') {
    return Buffer.from(JSON.stringify(body), 'utf8');
  }
  return Buffer.from(String(body), 'utf8');
}

/**
 * Execute an outbound HTTP or HTTPS request using Node's built-in http/https modules.
 */
export function runHttpRequest(options = {}) {
  const method = String(options.method || 'GET')
    .trim()
    .toUpperCase();

  if (!method || !/^[A-Z]+$/.test(method)) {
    return Promise.reject(new Error(`Invalid HTTP method: "${options.method}"`));
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(String(options.url || '').trim());
  } catch {
    return Promise.reject(new Error(`Invalid request URL: "${options.url ?? ''}"`));
  }

  if (!ALLOWED_PROTOCOLS.has(parsedUrl.protocol)) {
    return Promise.reject(new Error(`Unsupported URL protocol: "${parsedUrl.protocol}"`));
  }

  const timeoutRaw = options.timeoutMs ?? options.timeout ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs =
    typeof timeoutRaw === 'number' && Number.isFinite(timeoutRaw) && timeoutRaw > 0
      ? timeoutRaw
      : DEFAULT_TIMEOUT_MS;

  const ignoreUntrustedCerts = Boolean(options.ignoreUntrustedCerts);
  const headers = normalizeRequestHeaders(options.headers);
  const bodyBuffer = serializeBody(options.body);

  if (bodyBuffer !== null && !hasHeader(headers, 'content-length')) {
    headers['Content-Length'] = String(bodyBuffer.byteLength);
  }

  const isHttps = parsedUrl.protocol === 'https:';
  const transport = isHttps ? https : http;

  const requestOptions = {
    protocol: parsedUrl.protocol,
    hostname: parsedUrl.hostname,
    port: parsedUrl.port ? Number(parsedUrl.port) : undefined,
    path: `${parsedUrl.pathname}${parsedUrl.search}`,
    method,
    headers,
    agent: false,
  };

  if (isHttps) {
    requestOptions.rejectUnauthorized = !ignoreUntrustedCerts;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutHandle = null;
    const startTime = performance.now();

    const finishError = (err) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      reject(err);
    };

    const req = transport.request(requestOptions, (res) => {
      const chunks = [];

      res.on('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });

      res.on('end', () => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }

        const rawBody = Buffer.concat(chunks);
        const durationMs = Number(Math.max(0, performance.now() - startTime).toFixed(2));
        const status = res.statusCode ?? 0;
        const statusText = res.statusMessage || http.STATUS_CODES[status] || '';

        resolve({
          status,
          statusText,
          headers: { ...res.headers },
          body: rawBody.toString('utf8'),
          durationMs,
          sizeBytes: rawBody.byteLength,
        });
      });

      res.on('error', finishError);
    });

    const triggerTimeout = () => {
      const timeoutError = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutError.code = 'ETIMEDOUT';
      req.destroy(timeoutError);
    };

    timeoutHandle = setTimeout(triggerTimeout, timeoutMs);
    req.setTimeout(timeoutMs, triggerTimeout);
    req.on('error', finishError);

    if (bodyBuffer !== null) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}
