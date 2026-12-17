import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  interpolateString,
  parseQueryParams,
  mergeQueryParams,
  parseRawKeyValue,
  serializeKeyValueToRaw,
  formatBytes,
} from '../server/interpolation.js';

describe('interpolateString', () => {
  it('replaces multiple variables in a single template', () => {
    const result = interpolateString('https://{{host}}:{{port}}/api/{{version}}', {
      host: '127.0.0.1',
      port: 3000,
      version: 'v2',
    });
    assert.equal(result, 'https://127.0.0.1:3000/api/v2');
  });

  it('trims whitespace inside variable braces and handles falsy defined values', () => {
    const result = interpolateString('count={{ count }}&ok={{ ok }}&empty={{ empty }}', {
      count: 0,
      ok: false,
      empty: '',
    });
    assert.equal(result, 'count=0&ok=false&empty=');
  });

  it('preserves placeholders for missing, null, or undefined variables', () => {
    const result = interpolateString('{{present}}-{{missing}}-{{nil}}-{{undef}}', {
      present: 'yes',
      nil: null,
      undef: undefined,
    });
    assert.equal(result, 'yes-{{missing}}-{{nil}}-{{undef}}');
  });

  it('resolves nested variable definitions recursively', () => {
    const result = interpolateString('{{baseUrl}}/users', {
      protocol: 'https',
      host: 'api.local',
      baseUrl: '{{protocol}}://{{host}}/v1',
    });
    assert.equal(result, 'https://api.local/v1/users');
  });

  it('resolves nested placeholder expressions like {{url_{{env}}}}', () => {
    const result = interpolateString('{{url_{{env}}}}/health', {
      env: 'staging',
      host_staging: 'staging.internal',
      url_staging: 'https://{{host_staging}}',
    });
    assert.equal(result, 'https://staging.internal/health');
  });

  it('stops safely on direct and indirect circular references', () => {
    const direct = interpolateString('{{self}}', { self: 'prefix-{{self}}' });
    assert.equal(direct, 'prefix-{{self}}');

    const indirect = interpolateString('{{a}}', { a: '{{b}}', b: '{{a}}' });
    assert.equal(indirect, '{{a}}');
  });

  it('handles nullish and non-string templates safely', () => {
    assert.equal(interpolateString(null, { a: 1 }), '');
    assert.equal(interpolateString(undefined, { a: 1 }), '');
    assert.equal(interpolateString(42, {}), '42');
  });
});

describe('mergeQueryParams & parseQueryParams', () => {
  it('syncs enabled query params onto a URL while preserving base and hash', () => {
    const url = mergeQueryParams('https://api.local/items?stale=1#results', [
      { key: 'page', value: '2', enabled: true },
      { key: 'debug', value: 'true', enabled: false },
      { key: 'limit', value: '50', enabled: true },
    ]);
    assert.equal(url, 'https://api.local/items?page=2&limit=50#results');
  });

  it('removes the query string when params are empty or all disabled', () => {
    const url = mergeQueryParams('https://api.local/items?a=1&b=2#top', [
      { key: 'a', value: '1', enabled: false },
    ]);
    assert.equal(url, 'https://api.local/items#top');
  });

  it('preserves {{variable}} placeholders unescaped while encoding special characters', () => {
    const url = mergeQueryParams('{{baseUrl}}/search', [
      { key: 'q', value: 'hello world & {{term}}', enabled: true },
      { key: 'token', value: '{{authToken}}', enabled: true },
    ]);
    assert.equal(url, '{{baseUrl}}/search?q=hello%20world%20%26%20{{term}}&token={{authToken}}');
  });

  it('skips entries with blank keys and preserves duplicate keys', () => {
    const url = mergeQueryParams('/filter', [
      { key: '   ', value: 'ignored', enabled: true },
      { key: 'tag', value: 'alpha', enabled: true },
      { key: 'tag', value: 'beta', enabled: true },
    ]);
    assert.equal(url, '/filter?tag=alpha&tag=beta');
  });

  it('supports additive merging when preserveExisting is true', () => {
    const url = mergeQueryParams(
      'https://api.local/items?existing=1',
      [{ key: 'added', value: '2', enabled: true }],
      { preserveExisting: true },
    );
    assert.equal(url, 'https://api.local/items?existing=1&added=2');
  });

  it('round-trips query params between parseQueryParams and mergeQueryParams', () => {
    const initialUrl = 'https://api.local/users?role=admin&q=jane%20doe&tag={{env}}#profile';
    const parsed = parseQueryParams(initialUrl);
    assert.deepEqual(parsed, [
      { key: 'role', value: 'admin', enabled: true },
      { key: 'q', value: 'jane doe', enabled: true },
      { key: 'tag', value: '{{env}}', enabled: true },
    ]);

    const rebuilt = mergeQueryParams(initialUrl, parsed);
    assert.equal(rebuilt, initialUrl);
  });
});

describe('parseRawKeyValue & serializeKeyValueToRaw', () => {
  it('parses Key: Value lines including colons inside values and CRLF endings', () => {
    const raw = [
      'Content-Type: application/json',
      'Authorization: Bearer token:with:colons',
      '',
      'X-Empty:',
      '   # X-Disabled: secret',
      '# plain comment without colon',
    ].join('\r\n');

    assert.deepEqual(parseRawKeyValue(raw), [
      { key: 'Content-Type', value: 'application/json', enabled: true },
      { key: 'Authorization', value: 'Bearer token:with:colons', enabled: true },
      { key: 'X-Empty', value: '', enabled: true },
      { key: 'X-Disabled', value: 'secret', enabled: false },
    ]);
  });

  it('serializes entries and round-trips cleanly back to structured KV rows', () => {
    const entries = [
      { key: 'Accept', value: 'application/json', enabled: true },
      { key: 'X-Trace-Id', value: '123:456', enabled: false },
      { key: 'X-Flag', value: '', enabled: true },
      { key: '', value: 'ignored', enabled: true },
    ];

    const raw = serializeKeyValueToRaw(entries);
    assert.equal(raw, 'Accept: application/json\n# X-Trace-Id: 123:456\nX-Flag:');

    const reparsed = parseRawKeyValue(raw);
    assert.deepEqual(reparsed, [
      { key: 'Accept', value: 'application/json', enabled: true },
      { key: 'X-Trace-Id', value: '123:456', enabled: false },
      { key: 'X-Flag', value: '', enabled: true },
    ]);
  });

  it('supports custom delimiters such as "=" for env/form parsing', () => {
    const entries = [
      { key: 'API_URL', value: 'http://127.0.0.1:3000', enabled: true },
      { key: 'DEBUG', value: '1', enabled: false },
    ];
    const raw = serializeKeyValueToRaw(entries, { delimiter: '=' });
    assert.equal(raw, 'API_URL=http://127.0.0.1:3000\n# DEBUG=1');
    assert.deepEqual(parseRawKeyValue(raw, { delimiter: '=' }), entries);
  });
});

describe('formatBytes', () => {
  it('handles zero, negative, and non-finite inputs', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(-128), '0 B');
    assert.equal(formatBytes(Number.NaN), '0 B');
    assert.equal(formatBytes(null), '0 B');
  });

  it('formats byte values below 1 KB as whole bytes', () => {
    assert.equal(formatBytes(1), '1 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1023), '1023 B');
  });

  it('formats KB, MB, and GB values with clean decimal precision', () => {
    assert.equal(formatBytes(1024), '1 KB');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(1024 * 1024), '1 MB');
    assert.equal(formatBytes(2.25 * 1024 * 1024), '2.25 MB');
    assert.equal(formatBytes(1024 * 1024 * 1024), '1 GB');
  });
});
