const PLACEHOLDER_RE = /{{\s*([^{}]+?)\s*}}/g;
const MAX_INTERPOLATION_DEPTH = 10;

/**
 * Resolve a single variable key recursively while guarding against reference cycles.
 * Returns null if the variable is undefined, null, or part of an active cycle.
 */
function resolveVariableValue(rawKey, variables, seen, depth) {
  const key = rawKey.trim();
  if (!key || !Object.hasOwn(variables, key)) {
    return null;
  }

  const rawValue = variables[key];
  if (rawValue === undefined || rawValue === null) {
    return null;
  }

  if (seen.has(key)) {
    return null;
  }

  const nextSeen = new Set(seen);
  nextSeen.add(key);
  return resolveTemplate(String(rawValue), variables, nextSeen, depth + 1);
}

/**
 * Resolve {{variable}} placeholders in text, supporting nested variable values
 * and nested placeholder syntax like {{prefix_{{env}}}}.
 */
function resolveTemplate(text, variables, seen, depth) {
  if (depth >= MAX_INTERPOLATION_DEPTH) {
    return text;
  }

  let nestedPlaceholderResolved = false;

  const replaced = text.replace(PLACEHOLDER_RE, (match, rawKey, offset, fullStr) => {
    const before = fullStr.slice(0, offset);
    const isInsideOuterBraces = before.lastIndexOf('{{') > before.lastIndexOf('}}');

    const resolved = resolveVariableValue(rawKey, variables, seen, depth);
    if (resolved === null) {
      return match;
    }

    if (isInsideOuterBraces) {
      nestedPlaceholderResolved = true;
    }
    return resolved;
  });

  if (nestedPlaceholderResolved) {
    return resolveTemplate(replaced, variables, seen, depth + 1);
  }

  return replaced;
}

/**
 * Interpolate {{variable}} placeholders in a template string using a variables map.
 * Missing or cyclic variables keep their original {{variable}} placeholder intact.
 */
export function interpolateString(template, variables = {}) {
  if (template === undefined || template === null) {
    return '';
  }

  const str = typeof template === 'string' ? template : String(template);
  const vars = variables && typeof variables === 'object' ? variables : {};
  return resolveTemplate(str, vars, new Set(), 0);
}

/**
 * Encode a query key or value while keeping {{variable}} placeholders unescaped.
 */
function encodePreservingVars(value) {
  const str = value === undefined || value === null ? '' : String(value);
  return str
    .split(/({{[^{}]+}})/g)
    .map((part) => (part.startsWith('{{') && part.endsWith('}}') ? part : encodeURIComponent(part)))
    .join('');
}

function safeDecodeQueryComponent(value) {
  const normalized = value.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
}

/**
 * Extract structured query parameter rows from a URL string.
 */
export function parseQueryParams(url) {
  if (!url || typeof url !== 'string') {
    return [];
  }

  const hashIdx = url.indexOf('#');
  const mainPart = hashIdx === -1 ? url : url.slice(0, hashIdx);
  const qIdx = mainPart.indexOf('?');
  if (qIdx === -1) {
    return [];
  }

  const queryStr = mainPart.slice(qIdx + 1);
  if (!queryStr) {
    return [];
  }

  const params = [];
  for (const segment of queryStr.split('&')) {
    if (!segment) {
      continue;
    }
    const eqIdx = segment.indexOf('=');
    const rawKey = eqIdx === -1 ? segment : segment.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : segment.slice(eqIdx + 1);
    const key = safeDecodeQueryComponent(rawKey);
    if (!key) {
      continue;
    }
    params.push({
      key,
      value: safeDecodeQueryComponent(rawVal),
      enabled: true,
    });
  }

  return params;
}

/**
 * Sync structured query param rows onto a URL string, preserving base path,
 * {{variable}} placeholders, and any #hash fragment.
 */
export function mergeQueryParams(url, params = [], options = {}) {
  const str = url === undefined || url === null ? '' : String(url);
  const hashIdx = str.indexOf('#');
  const mainPart = hashIdx === -1 ? str : str.slice(0, hashIdx);
  const hashPart = hashIdx === -1 ? '' : str.slice(hashIdx);

  const qIdx = mainPart.indexOf('?');
  const base = qIdx === -1 ? mainPart : mainPart.slice(0, qIdx);

  const list = Array.isArray(params) ? params : [];
  const effectiveParams = options.preserveExisting
    ? [...parseQueryParams(mainPart), ...list]
    : list;

  const serialized = [];
  for (const entry of effectiveParams) {
    if (!entry || entry.enabled === false) {
      continue;
    }
    const key = entry.key === undefined || entry.key === null ? '' : String(entry.key);
    if (key.trim() === '') {
      continue;
    }
    const encodedKey = encodePreservingVars(key);
    const encodedVal = encodePreservingVars(entry.value ?? '');
    serialized.push(`${encodedKey}=${encodedVal}`);
  }

  if (serialized.length === 0) {
    return `${base}${hashPart}`;
  }

  return `${base}?${serialized.join('&')}${hashPart}`;
}

/**
 * Parse raw "Key: Value" lines (with optional "# " prefix for disabled entries)
 * into structured { key, value, enabled } objects.
 */
export function parseRawKeyValue(rawText, options = {}) {
  if (!rawText || typeof rawText !== 'string') {
    return [];
  }

  const delimiter = options.delimiter ?? ':';
  const rows = [];

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    let enabled = true;
    let content = trimmed;
    if (content.startsWith('#')) {
      enabled = false;
      content = content.slice(1).trim();
    }

    const sepIdx = content.indexOf(delimiter);
    if (sepIdx === -1) {
      continue;
    }

    const key = content.slice(0, sepIdx).trim();
    if (!key) {
      continue;
    }

    const value = content.slice(sepIdx + delimiter.length).trim();
    rows.push({ key, value, enabled });
  }

  return rows;
}

/**
 * Serialize structured { key, value, enabled } entries into raw "Key: Value" lines.
 * Disabled entries are prefixed with "# " so they round-trip cleanly.
 */
export function serializeKeyValueToRaw(entries = [], options = {}) {
  if (!Array.isArray(entries)) {
    return '';
  }

  const delimiter = options.delimiter ?? ':';
  const lines = [];

  for (const entry of entries) {
    if (!entry) {
      continue;
    }
    const key = entry.key === undefined || entry.key === null ? '' : String(entry.key).trim();
    if (!key) {
      continue;
    }
    const value = entry.value === undefined || entry.value === null ? '' : String(entry.value);
    const separator = delimiter === ':' ? (value === '' ? ':' : ': ') : delimiter;
    const line = `${key}${separator}${value}`;
    lines.push(entry.enabled === false ? `# ${line}` : line);
  }

  return lines.join('\n');
}

/**
 * Format a byte count into a human-readable B / KB / MB / GB / TB string.
 */
export function formatBytes(bytes, decimals = 2) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1);

  if (unitIndex === 0) {
    return `${Math.round(bytes)} B`;
  }

  const scaled = bytes / k ** unitIndex;
  const precision = Math.max(0, decimals);
  return `${Number(scaled.toFixed(precision))} ${units[unitIndex]}`;
}
