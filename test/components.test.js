import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// --- Minimal Light DOM Shim for testing Web Components under Node.js ---

function toKebabCase(prop) {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

function toCamelCase(attr) {
  return attr.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function parseSingleSelector(part) {
  let rest = part.trim();
  if (!rest) return null;

  let tag = null;
  let id = null;
  const classes = [];
  const attrs = [];

  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    tag = tagMatch[0].toUpperCase();
    rest = rest.slice(tagMatch[0].length);
  }

  while (rest.length > 0) {
    if (rest[0] === '#') {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m) break;
      id = m[1];
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '.') {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) break;
      classes.push(m[1]);
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '[') {
      const end = rest.indexOf(']');
      if (end === -1) break;
      const expr = rest.slice(1, end).trim();
      rest = rest.slice(end + 1);
      const eq = expr.indexOf('=');
      if (eq === -1) {
        attrs.push({ name: expr.toLowerCase(), value: null });
      } else {
        const name = expr.slice(0, eq).trim().toLowerCase();
        let val = expr.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        attrs.push({ name, value: val });
      }
    } else {
      break;
    }
  }

  return { tag, id, classes, attrs };
}

function matchesCompound(el, parsed) {
  if (!el || el.nodeType !== 1 || !parsed) return false;
  if (parsed.tag && el.tagName !== parsed.tag) return false;
  if (parsed.id && el.id !== parsed.id) return false;
  for (const cls of parsed.classes) {
    if (!el.classList.contains(cls)) return false;
  }
  for (const attr of parsed.attrs) {
    if (!el.hasAttribute(attr.name)) return false;
    if (attr.value !== null && el.getAttribute(attr.name) !== attr.value) return false;
  }
  return true;
}

function matchesSelector(el, selector) {
  const alternatives = selector.split(',').map((s) => s.trim()).filter(Boolean);
  for (const alt of alternatives) {
    const tokens = alt.split(/\s+/).map(parseSingleSelector).filter(Boolean);
    if (tokens.length === 0) continue;
    if (!matchesCompound(el, tokens[tokens.length - 1])) continue;
    let cursor = el.parentElement;
    let idx = tokens.length - 2;
    while (idx >= 0 && cursor) {
      if (matchesCompound(cursor, tokens[idx])) {
        idx -= 1;
      }
      cursor = cursor.parentElement;
    }
    if (idx < 0) return true;
  }
  return false;
}

class ShimEvent {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._propagationStopped = false;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this._propagationStopped = true;
  }
}

class ShimCustomEvent extends ShimEvent {
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail ?? null;
  }
}

class ShimNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = new Map();
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === globalThis.document?.documentElement || cur === globalThis.document?.body) {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(type, fn) {
    if (typeof fn !== 'function') return;
    if (!this._listeners.has(type)) {
      this._listeners.set(type, new Set());
    }
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event) {
    event.target = this;
    let cur = this;
    while (cur) {
      event.currentTarget = cur;
      const set = cur._listeners?.get(event.type);
      if (set) {
        for (const fn of [...set]) {
          fn.call(cur, event);
        }
      }
      if (!event.bubbles || event._propagationStopped) {
        break;
      }
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }

  _notifyConnection(connected) {
    if (this.nodeType === 1) {
      if (connected && typeof this.connectedCallback === 'function') {
        this.connectedCallback();
      } else if (!connected && typeof this.disconnectedCallback === 'function') {
        this.disconnectedCallback();
      }
    }
    for (const child of [...this.childNodes]) {
      child._notifyConnection(connected);
    }
  }

  appendChild(child) {
    if (child.nodeType === 11) {
      const items = [...child.childNodes];
      for (const item of items) {
        this.appendChild(item);
      }
      return child;
    }
    const wasConnected = child.isConnected;
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    if (this.isConnected && !wasConnected) {
      child._notifyConnection(true);
    }
    return child;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx === -1) return child;
    const wasConnected = this.isConnected;
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    if (wasConnected) {
      child._notifyConnection(false);
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const existing of [...this.childNodes]) {
      this.removeChild(existing);
    }
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.appendChild(globalThis.document.createTextNode(node));
      } else if (node) {
        this.appendChild(node);
      }
    }
  }

  remove() {
    this.parentNode?.removeChild(this);
  }
}

class ShimText extends ShimNode {
  constructor(text) {
    super(3);
    this.nodeValue = String(text ?? '');
  }

  get textContent() {
    return this.nodeValue;
  }

  set textContent(val) {
    this.nodeValue = String(val ?? '');
  }
}

class ShimDocumentFragment extends ShimNode {
  constructor() {
    super(11);
  }
}

class ShimHTMLElement extends ShimNode {
  constructor() {
    super(1);
    this.tagName = 'DIV';
    this._attrs = new Map();
    this._value = undefined;
    this._checked = false;
    this._selected = false;
    this.style = {};

    const self = this;
    this.dataset = new Proxy(
      {},
      {
        get(_, prop) {
          if (typeof prop !== 'string') return undefined;
          return self.getAttribute(`data-${toKebabCase(prop)}`) ?? undefined;
        },
        set(_, prop, val) {
          self.setAttribute(`data-${toKebabCase(String(prop))}`, String(val));
          return true;
        },
        ownKeys() {
          return [...self._attrs.keys()]
            .filter((k) => k.startsWith('data-'))
            .map((k) => toCamelCase(k.slice(5)));
        },
      },
    );

    this.classList = {
      add(...tokens) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.add(t);
        self.className = [...set].join(' ');
      },
      remove(...tokens) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        for (const t of tokens) set.delete(t);
        self.className = [...set].join(' ');
      },
      toggle(token, force) {
        const has = this.contains(token);
        const shouldAdd = force !== undefined ? Boolean(force) : !has;
        if (shouldAdd) this.add(token);
        else this.remove(token);
        return shouldAdd;
      },
      contains(token) {
        return self.className.split(/\s+/).filter(Boolean).includes(token);
      },
    };
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get nextElementSibling() {
    const siblings = this.parentNode?.children ?? [];
    const idx = siblings.indexOf(this);
    return idx >= 0 ? siblings[idx + 1] ?? null : null;
  }

  get previousElementSibling() {
    const siblings = this.parentNode?.children ?? [];
    const idx = siblings.indexOf(this);
    return idx > 0 ? siblings[idx - 1] ?? null : null;
  }

  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const next = String(value);
    const old = this._attrs.has(key) ? this._attrs.get(key) : null;
    this._attrs.set(key, next);
    if (key === 'checked') this._checked = true;
    if (key === 'value' && this.tagName !== 'SELECT') this._value = next;
    const observed = this.constructor.observedAttributes;
    if (Array.isArray(observed) && observed.includes(key) && typeof this.attributeChangedCallback === 'function') {
      this.attributeChangedCallback(key, old, next);
    }
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }

  removeAttribute(name) {
    const key = String(name).toLowerCase();
    const old = this._attrs.has(key) ? this._attrs.get(key) : null;
    this._attrs.delete(key);
    if (key === 'checked') this._checked = false;
    const observed = this.constructor.observedAttributes;
    if (Array.isArray(observed) && observed.includes(key) && typeof this.attributeChangedCallback === 'function') {
      this.attributeChangedCallback(key, old, null);
    }
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  get id() {
    return this.getAttribute('id') ?? '';
  }

  set id(v) {
    this.setAttribute('id', v);
  }

  get className() {
    return this.getAttribute('class') ?? '';
  }

  set className(v) {
    this.setAttribute('class', v);
  }

  get hidden() {
    return this.hasAttribute('hidden');
  }

  set hidden(v) {
    if (v) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }

  set disabled(v) {
    if (v) this.setAttribute('disabled', '');
    else this.removeAttribute('disabled');
  }

  get type() {
    return this.getAttribute('type') ?? '';
  }

  set type(v) {
    this.setAttribute('type', v);
  }

  get placeholder() {
    return this.getAttribute('placeholder') ?? '';
  }

  set placeholder(v) {
    this.setAttribute('placeholder', v);
  }

  get title() {
    return this.getAttribute('title') ?? '';
  }

  set title(v) {
    this.setAttribute('title', v);
  }

  get tabIndex() {
    const attr = this.getAttribute('tabindex');
    return attr !== null ? Number(attr) : -1;
  }

  set tabIndex(v) {
    this.setAttribute('tabindex', String(v));
  }

  get checked() {
    return this._checked;
  }

  set checked(v) {
    this._checked = Boolean(v);
    if (this._checked) this._attrs.set('checked', '');
    else this._attrs.delete('checked');
  }

  get value() {
    if (this.tagName === 'SELECT') {
      const options = this.querySelectorAll('option');
      const selected = options.find((opt) => opt._selected);
      return selected ? selected.value : options[0]?.value ?? '';
    }
    if (this.tagName === 'OPTION') {
      return this._value ?? this.getAttribute('value') ?? this.textContent;
    }
    return this._value ?? this.getAttribute('value') ?? '';
  }

  set value(v) {
    const str = v === undefined || v === null ? '' : String(v);
    if (this.tagName === 'SELECT') {
      const options = this.querySelectorAll('option');
      for (const opt of options) {
        opt._selected = opt.value === str;
      }
      this._value = str;
      return;
    }
    this._value = str;
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    for (const child of [...this.childNodes]) {
      this.removeChild(child);
    }
    const str = val === undefined || val === null ? '' : String(val);
    if (str !== '') {
      this.appendChild(new ShimText(str));
    }
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) {
          results.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  focus() {
    globalThis.document.activeElement = this;
  }

  select() {}

  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.type === 'checkbox') {
      this.checked = !this.checked;
      this.dispatchEvent(new ShimEvent('change', { bubbles: true }));
    }
    this.dispatchEvent(new ShimEvent('click', { bubbles: true }));
  }
}

function installDomShim() {
  const registry = new Map();

  const customElements = {
    define(name, ctor) {
      registry.set(String(name).toLowerCase(), ctor);
    },
    get(name) {
      return registry.get(String(name).toLowerCase());
    },
  };

  const documentElement = new ShimHTMLElement();
  documentElement.tagName = 'HTML';
  const body = new ShimHTMLElement();
  body.tagName = 'BODY';
  documentElement.appendChild(body);

  const document = {
    documentElement,
    body,
    activeElement: body,
    createElement(tagName) {
      const lower = String(tagName).toLowerCase();
      const Ctor = registry.get(lower);
      const node = Ctor ? new Ctor() : new ShimHTMLElement();
      node.tagName = String(tagName).toUpperCase();
      return node;
    },
    createTextNode(text) {
      return new ShimText(text);
    },
    createDocumentFragment() {
      return new ShimDocumentFragment();
    },
  };

  globalThis.HTMLElement = ShimHTMLElement;
  globalThis.Event = ShimEvent;
  globalThis.CustomEvent = ShimCustomEvent;
  globalThis.customElements = customElements;
  globalThis.document = document;

  return {
    setClipboardMock(writer) {
      const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      if (!desc || desc.configurable) {
        Object.defineProperty(globalThis, 'navigator', {
          value: { clipboard: { writeText: writer } },
          configurable: true,
          writable: true,
        });
      } else if (globalThis.navigator) {
        Object.defineProperty(globalThis.navigator, 'clipboard', {
          value: { writeText: writer },
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

const { setClipboardMock } = installDomShim();

await Promise.all([
  import('../public/components/kv-editor.js'),
  import('../public/components/request-bar.js'),
  import('../public/components/request-editor.js'),
  import('../public/components/response-viewer.js'),
  import('../public/components/collection-sidebar.js'),
  import('../public/components/env-bar.js'),
]);

describe('Light DOM Web Components', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    document.activeElement = document.body;
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('<kv-editor> manages rows, Cookie suggestions, focus preservation, and KV/Raw round-tripping', () => {
    const kv = document.createElement('kv-editor');
    kv.setAttribute('label', 'Headers');
    kv.setAttribute('suggestions', 'Cookie,Authorization,Content-Type');
    kv.rows = [
      { key: 'Accept', value: 'application/json', enabled: true },
      { key: 'Cookie', value: 'sid=abc', enabled: true },
    ];
    document.body.appendChild(kv);

    const events = [];
    kv.addEventListener('kv-change', (e) => events.push(e.detail));

    // Renders in Light DOM with datalist including explicit Cookie suggestion
    assert.equal(kv.querySelectorAll('.kv-row').length, 2);
    const options = kv.querySelectorAll('datalist option').map((o) => o.value);
    assert.ok(options.includes('Cookie'));

    // Edit input value in place without losing active focus
    const firstVal = kv.querySelectorAll('.kv-row input[data-field="value"]')[0];
    firstVal.focus();
    firstVal.value = 'text/plain';
    firstVal.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.activeElement, firstVal);
    assert.equal(events.at(-1).rows[0].value, 'text/plain');

    // Disable second row via checkbox click
    const secondCheck = kv.querySelectorAll('.kv-row input[type="checkbox"]')[1];
    secondCheck.click();
    assert.equal(events.at(-1).rows[1].enabled, false);
    assert.ok(kv.querySelectorAll('.kv-row')[1].classList.contains('is-disabled'));

    // Toggle to Raw mode and verify disabled row is commented with "# "
    let modeChanged = null;
    kv.addEventListener('kv-mode-change', (e) => {
      modeChanged = e.detail.mode;
    });
    kv.querySelector('[data-role="toggle-mode"]').click();
    assert.equal(modeChanged, 'raw');

    const rawArea = kv.querySelector('[data-role="raw-input"]');
    assert.equal(rawArea.value, 'Accept: text/plain\n# Cookie: sid=abc');

    // Edit raw text and switch back to Key-Value mode
    rawArea.value = 'Cookie: sid=xyz\nX-Test: 1';
    rawArea.dispatchEvent(new Event('input', { bubbles: true }));
    kv.querySelector('[data-role="toggle-mode"]').click();
    assert.equal(modeChanged, 'kv');
    assert.deepEqual(kv.rows, [
      { key: 'Cookie', value: 'sid=xyz', enabled: true },
      { key: 'X-Test', value: '1', enabled: true },
    ]);

    // Add and remove rows
    kv.querySelector('[data-action="add"]').click();
    assert.equal(kv.querySelectorAll('.kv-row').length, 3);
    kv.querySelectorAll('[data-action="remove"]')[2].click();
    assert.equal(kv.querySelectorAll('.kv-row').length, 2);
  });

  it('<request-bar> emits change/send events and reflects SSL & loading state', () => {
    const bar = document.createElement('request-bar');
    document.body.appendChild(bar);

    const changes = [];
    const sends = [];
    bar.addEventListener('request-bar-change', (e) => changes.push(e.detail));
    bar.addEventListener('request-send', (e) => sends.push(e.detail));

    const methodSelect = bar.querySelector('[data-role="method"]');
    methodSelect.value = 'POST';
    methodSelect.dispatchEvent(new Event('change', { bubbles: true }));

    const urlInput = bar.querySelector('[data-role="url"]');
    urlInput.value = 'https://{{host}}/api';
    urlInput.dispatchEvent(new Event('input', { bubbles: true }));

    const sslCheckbox = bar.querySelector('[data-role="ssl-toggle"]');
    sslCheckbox.click();
    assert.ok(bar.querySelector('.ssl-toggle').classList.contains('is-enabled'));
    assert.deepEqual(changes.at(-1), {
      method: 'POST',
      url: 'https://{{host}}/api',
      ignoreUntrustedCerts: true,
    });

    // Send via button and Enter key
    bar.querySelector('[data-role="send"]').click();
    urlInput.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Enter' }),
    );
    assert.equal(sends.length, 2);

    // Loading state disables Send and blocks duplicate sends
    bar.loading = true;
    assert.equal(bar.querySelector('[data-role="send"]').disabled, true);
    assert.equal(bar.querySelector('[data-role="spinner"]').hidden, false);
    bar.querySelector('[data-role="send"]').click();
    assert.equal(sends.length, 2);
  });

  it('<request-editor> switches tabs with keyboard arrows, syncs KV tabs, and validates/prettifies JSON', () => {
    const editor = document.createElement('request-editor');
    editor.setState({
      params: [{ key: 'q', value: 'test', enabled: true }],
      headers: [{ key: 'Cookie', value: 'a=1', enabled: true }],
      bodyMode: 'json',
      body: '{"ok":true}',
    });
    document.body.appendChild(editor);

    const changes = [];
    editor.addEventListener('request-editor-change', (e) => changes.push(e.detail));

    // Check tab badges
    assert.equal(editor.querySelector('[data-tab="params"]').textContent, 'Params (1)');
    assert.equal(editor.querySelector('[data-tab="headers"]').textContent, 'Headers (1)');

    // Keyboard ArrowRight switches from params -> headers -> body
    const paramsTab = editor.querySelector('[data-tab="params"]');
    paramsTab.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'ArrowRight' }),
    );
    assert.equal(editor.activeTab, 'headers');
    assert.equal(editor.querySelector('[data-panel="headers"]').hidden, false);

    editor.querySelector('[data-tab="headers"]').dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'ArrowRight' }),
    );
    assert.equal(editor.activeTab, 'body');

    // Prettify valid JSON
    editor.querySelector('[data-role="prettify"]').click();
    assert.equal(editor.body, '{\n  "ok": true\n}');
    assert.equal(editor.querySelector('[data-role="body-error"]').hidden, true);
    assert.ok(changes.length >= 1);

    // Malformed JSON shows validation banner
    const bodyInput = editor.querySelector('[data-role="body-input"]');
    bodyInput.value = '{"broken": ';
    bodyInput.dispatchEvent(new Event('input', { bubbles: true }));
    editor.querySelector('[data-role="prettify"]').click();
    const errorBanner = editor.querySelector('[data-role="body-error"]');
    assert.equal(errorBanner.hidden, false);
    assert.match(errorBanner.textContent, /Invalid JSON/);
  });

  it('<response-viewer> renders status colors, metrics, pretty/raw body, headers, and copies body', async () => {
    let copiedText = '';
    setClipboardMock(async (text) => {
      copiedText = text;
    });

    const viewer = document.createElement('response-viewer');
    document.body.appendChild(viewer);

    viewer.setResponse({
      status: 201,
      statusText: 'Created',
      headers: { 'content-type': 'application/json', 'x-req-id': '42' },
      body: '{"created":true,"id":7}',
      durationMs: 18.5,
      sizeBytes: 1536,
      resolvedUrl: 'http://127.0.0.1:3000/items',
    });

    const badge = viewer.querySelector('[data-role="status-badge"]');
    assert.equal(badge.textContent, '201 Created');
    assert.ok(badge.classList.contains('status-2xx'));
    assert.equal(viewer.querySelector('[data-role="duration"]').textContent, '18.5 ms');
    assert.equal(viewer.querySelector('[data-role="size"]').textContent, '1.5 KB');

    // Pretty mode formats JSON
    assert.equal(
      viewer.querySelector('[data-role="body-output"]').textContent,
      '{\n  "created": true,\n  "id": 7\n}',
    );

    // Toggle to Raw mode
    viewer.querySelector('[data-role="toggle-format"]').click();
    assert.equal(
      viewer.querySelector('[data-role="body-output"]').textContent,
      '{"created":true,"id":7}',
    );

    // Copy body
    await viewer.copyBody();
    assert.equal(copiedText, '{"created":true,"id":7}');

    // Switch to Headers tab
    viewer.querySelector('[data-tab="headers"]').click();
    assert.equal(viewer.querySelector('[data-panel="headers"]').hidden, false);
    assert.equal(viewer.querySelectorAll('[data-role="headers-table"] tr').length, 2);

    // Error state
    viewer.setError({ error: 'self signed certificate', code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    assert.ok(viewer.querySelector('[data-role="status-badge"]').classList.contains('status-err'));
    assert.equal(viewer.querySelector('[data-role="error-message"]').textContent, 'self signed certificate');
  });

  it('<collection-sidebar> filters collections/history and emits CRUD/selection events', () => {
    const sidebar = document.createElement('collection-sidebar');
    sidebar.setData({
      collections: [
        {
          id: 'c1',
          name: 'Users',
          requests: [
            { id: 'r1', name: 'Get Users', method: 'GET', url: '{{base}}/users' },
            { id: 'r2', name: 'Create User', method: 'POST', url: '{{base}}/users' },
          ],
        },
      ],
      history: [
        { id: 'h1', method: 'DELETE', url: 'http://127.0.0.1/items/1', status: 204 },
      ],
      activeRequestId: 'r1',
    });
    document.body.appendChild(sidebar);

    const emitted = [];
    for (const type of [
      'collection-create',
      'request-select',
      'request-duplicate',
      'request-delete',
      'history-select',
      'history-clear',
    ]) {
      sidebar.addEventListener(type, (e) => emitted.push({ type, detail: e.detail }));
    }

    // Filter down to POST request while keeping focus
    const filterInput = sidebar.querySelector('[data-role="filter"]');
    filterInput.focus();
    filterInput.value = 'create';
    filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert.equal(document.activeElement, filterInput);
    assert.equal(sidebar.querySelectorAll('[data-role="select-request"]').length, 1);
    assert.equal(sidebar.querySelectorAll('[data-role="select-history"]').length, 0);

    // Escape clears filter
    filterInput.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' }),
    );
    assert.equal(sidebar.filter, '');
    assert.equal(sidebar.querySelectorAll('[data-role="select-request"]').length, 2);

    // Select request & history item
    sidebar.querySelector('[data-role="select-request"]').click();
    sidebar.querySelector('[data-role="select-history"]').click();
    assert.equal(emitted[0].type, 'request-select');
    assert.equal(emitted[0].detail.request.id, 'r1');
    assert.equal(emitted[1].type, 'history-select');

    // Create collection via inline form
    sidebar.querySelector('[data-role="new-collection"]').click();
    const newColInput = sidebar.querySelector('[data-role="new-collection-name"]');
    newColInput.value = 'Billing';
    sidebar.querySelector('[data-role="confirm-new-collection"]').click();
    assert.deepEqual(emitted.at(-1), {
      type: 'collection-create',
      detail: { name: 'Billing' },
    });
  });

  it('<env-bar> selects environments, creates/saves variables in drawer, and closes on Escape', () => {
    const envBar = document.createElement('env-bar');
    envBar.setEnvironments(
      [
        { name: 'local', variables: [{ key: 'host', value: '127.0.0.1', enabled: true }] },
        { name: 'staging', variables: [{ key: 'host', value: 'staging.local', enabled: true }] },
      ],
      'local',
    );
    document.body.appendChild(envBar);

    const events = [];
    for (const type of ['env-select', 'env-create', 'env-save', 'env-delete']) {
      envBar.addEventListener(type, (e) => events.push({ type, detail: e.detail }));
    }

    // Switch environment
    const select = envBar.querySelector('[data-role="env-select"]');
    select.value = 'staging';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    assert.deepEqual(events.at(-1), { type: 'env-select', detail: { name: 'staging' } });

    // Open drawer, edit vars, and save
    envBar.querySelector('[data-role="toggle-drawer"]').click();
    assert.equal(envBar.drawerOpen, true);
    const kv = envBar.querySelector('[data-role="env-kv"]');
    kv.querySelector('[data-action="add"]').click();
    const keys = kv.querySelectorAll('input[data-field="key"]');
    const vals = kv.querySelectorAll('input[data-field="value"]');
    keys[1].value = 'token';
    keys[1].dispatchEvent(new Event('input', { bubbles: true }));
    vals[1].value = 'xyz';
    vals[1].dispatchEvent(new Event('input', { bubbles: true }));

    envBar.querySelector('[data-role="save-env"]').click();
    assert.deepEqual(events.at(-1), {
      type: 'env-save',
      detail: {
        name: 'staging',
        variables: [
          { key: 'host', value: 'staging.local', enabled: true },
          { key: 'token', value: 'xyz', enabled: true },
        ],
      },
    });

    // Escape closes drawer
    envBar
      .querySelector('[data-role="env-drawer"]')
      .dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' }));
    assert.equal(envBar.drawerOpen, false);
  });
});
