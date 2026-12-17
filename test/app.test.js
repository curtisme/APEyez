import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.js';

// --- Minimal Light DOM Shim for testing app.js under Node.js ---

function toKebabCase(prop) {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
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
      if (matchesCompound(cursor, tokens[idx])) idx -= 1;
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
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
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
        for (const fn of [...set]) fn.call(cur, event);
      }
      if (!event.bubbles || event._propagationStopped) break;
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }
  _notifyConnection(connected) {
    if (this.nodeType === 1) {
      if (connected && typeof this.connectedCallback === 'function') this.connectedCallback();
      else if (!connected && typeof this.disconnectedCallback === 'function') this.disconnectedCallback();
    }
    for (const child of [...this.childNodes]) child._notifyConnection(connected);
  }
  appendChild(child) {
    const wasConnected = child.isConnected;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    if (this.isConnected && !wasConnected) child._notifyConnection(true);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx === -1) return child;
    const wasConnected = this.isConnected;
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    if (wasConnected) child._notifyConnection(false);
    return child;
  }
  replaceChildren(...nodes) {
    for (const existing of [...this.childNodes]) this.removeChild(existing);
    for (const node of nodes) {
      if (typeof node === 'string') this.appendChild(globalThis.document.createTextNode(node));
      else if (node) this.appendChild(node);
    }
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
          return typeof prop === 'string'
            ? self.getAttribute(`data-${toKebabCase(prop)}`) ?? undefined
            : undefined;
        },
        set(_, prop, val) {
          self.setAttribute(`data-${toKebabCase(String(prop))}`, String(val));
          return true;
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
        const shouldAdd = force !== undefined ? Boolean(force) : !this.contains(token);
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
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const next = String(value);
    this._attrs.set(key, next);
    if (key === 'checked') this._checked = true;
    if (key === 'value' && this.tagName !== 'SELECT') this._value = next;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === 'checked') this._checked = false;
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
      for (const opt of options) opt._selected = opt.value === str;
      this._value = str;
      return;
    }
    this._value = str;
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(val) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    const str = val === undefined || val === null ? '' : String(val);
    if (str !== '') this.appendChild(new ShimText(str));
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
        if (child.matches(selector)) results.push(child);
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
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      body.addEventListener(type, fn);
    },
    removeEventListener(type, fn) {
      body.removeEventListener(type, fn);
    },
  };

  globalThis.HTMLElement = ShimHTMLElement;
  globalThis.Event = ShimEvent;
  globalThis.CustomEvent = ShimCustomEvent;
  globalThis.customElements = {
    define(name, ctor) {
      registry.set(String(name).toLowerCase(), ctor);
    },
    get(name) {
      return registry.get(String(name).toLowerCase());
    },
  };
  globalThis.document = document;
}

installDomShim();
const { createApiClient, createAppController } = await import('../public/app.js');

function buildAppMount() {
  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const envBar = document.createElement('env-bar');
  envBar.id = 'env-bar';

  const workspace = document.createElement('main');
  const sidebar = document.createElement('collection-sidebar');
  sidebar.id = 'collection-sidebar';

  const main = document.createElement('section');
  const requestBar = document.createElement('request-bar');
  requestBar.id = 'request-bar';
  const requestEditor = document.createElement('request-editor');
  requestEditor.id = 'request-editor';
  const responseViewer = document.createElement('response-viewer');
  responseViewer.id = 'response-viewer';

  main.appendChild(requestBar);
  main.appendChild(requestEditor);
  main.appendChild(responseViewer);
  workspace.appendChild(sidebar);
  workspace.appendChild(main);

  const statusMsg = document.createElement('span');
  statusMsg.setAttribute('data-role', 'status-message');

  const saveModal = document.createElement('div');
  saveModal.setAttribute('data-role', 'save-modal');
  saveModal.hidden = true;

  const saveName = document.createElement('input');
  saveName.type = 'text';
  saveName.setAttribute('data-role', 'save-request-name');
  const saveColSelect = document.createElement('select');
  saveColSelect.setAttribute('data-role', 'save-collection-select');
  const saveNewWrap = document.createElement('div');
  saveNewWrap.setAttribute('data-role', 'save-new-col-wrap');
  const saveNewCol = document.createElement('input');
  saveNewCol.type = 'text';
  saveNewCol.setAttribute('data-role', 'save-new-collection-name');
  const saveCancel = document.createElement('button');
  saveCancel.type = 'button';
  saveCancel.setAttribute('data-role', 'save-modal-cancel');
  const saveConfirm = document.createElement('button');
  saveConfirm.type = 'button';
  saveConfirm.setAttribute('data-role', 'save-modal-confirm');

  saveNewWrap.appendChild(saveNewCol);
  saveModal.appendChild(saveName);
  saveModal.appendChild(saveColSelect);
  saveModal.appendChild(saveNewWrap);
  saveModal.appendChild(saveCancel);
  saveModal.appendChild(saveConfirm);

  shell.appendChild(envBar);
  shell.appendChild(workspace);
  shell.appendChild(statusMsg);
  shell.appendChild(saveModal);
  document.body.appendChild(shell);

  return shell;
}

async function waitFor(predicate, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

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
          cookie: req.headers.cookie || null,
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

describe('index.html structure and focus order', () => {
  it('contains all mounted components, terminal stylesheet, module entrypoint, and clean tab order', async () => {
    const htmlPath = path.resolve(process.cwd(), 'public/index.html');
    const html = await fs.readFile(htmlPath, 'utf8');

    for (const expected of [
      '/styles/terminal.css',
      '/app.js',
      '<env-bar id="env-bar">',
      '<collection-sidebar id="collection-sidebar">',
      '<request-bar id="request-bar">',
      '<request-editor id="request-editor">',
      '<response-viewer id="response-viewer">',
      'data-role="save-modal"',
    ]) {
      assert.ok(html.includes(expected), `index.html missing ${expected}`);
    }

    // Ensure no positive tabindex overrides break natural DOM tab order
    assert.equal(/tabindex=["'][1-9]/i.test(html), false);
  });
});

describe('app.js integration & global keyboard shortcuts', () => {
  let tempDir;
  let appServer;
  let serverUrl;
  let echoServer;
  let controller;

  beforeEach(async () => {
    document.body.replaceChildren();
    document.activeElement = document.body;

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apeyez-app-'));
    appServer = createAppServer({
      port: 0,
      dataDir: tempDir,
      publicDir: path.resolve(process.cwd(), 'public'),
    });
    const started = await appServer.start();
    serverUrl = started.url;
    echoServer = await startEchoServer();
  });

  afterEach(async () => {
    controller?.destroy?.();
    document.body.replaceChildren();
    await echoServer?.close();
    await appServer?.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('syncs URL & query params, sends requests via Ctrl+Enter, saves via Ctrl+S, and updates history', async () => {
    const mount = buildAppMount();
    const memoryStorage = new Map();
    const api = createApiClient((url, init) => fetch(`${serverUrl}${url}`, init));

    controller = createAppController({
      root: document,
      api,
      storage: {
        getItem: (k) => memoryStorage.get(k) ?? null,
        setItem: (k, v) => memoryStorage.set(k, v),
      },
    });

    await controller.init();

    const envBar = mount.querySelector('#env-bar');
    const sidebar = mount.querySelector('#collection-sidebar');
    const requestBar = mount.querySelector('#request-bar');
    const requestEditor = mount.querySelector('#request-editor');
    const responseViewer = mount.querySelector('#response-viewer');

    // Create and populate an environment via env-bar events
    envBar.dispatchEvent(new CustomEvent('env-create', { bubbles: true, detail: { name: 'local' } }));
    await waitFor(() => controller.state.activeEnvironment === 'local');
    envBar.dispatchEvent(
      new CustomEvent('env-save', {
        bubbles: true,
        detail: {
          name: 'local',
          variables: [
            { key: 'base', value: echoServer.url, enabled: true },
            { key: 'sid', value: 'token-99', enabled: true },
          ],
        },
      }),
    );
    await waitFor(
      () => controller.state.environments.find((e) => e.name === 'local')?.variables?.length === 2,
    );

    // Typing URL with query string syncs Params KV editor
    const urlInput = requestBar.querySelector('[data-role="url"]');
    urlInput.value = '{{base}}/orders?page=1';
    urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert.deepEqual(requestEditor.params, [{ key: 'page', value: '1', enabled: true }]);

    // Editing Headers KV editor adds explicit Cookie header
    requestEditor.querySelector('kv-editor[data-section="headers"] [data-action="add"]').click();
    const headerKey = requestEditor.querySelector('kv-editor[data-section="headers"] input[data-field="key"]');
    const headerVal = requestEditor.querySelector('kv-editor[data-section="headers"] input[data-field="value"]');
    headerKey.value = 'Cookie';
    headerKey.dispatchEvent(new Event('input', { bubbles: true }));
    headerVal.value = 'sid={{sid}}';
    headerVal.dispatchEvent(new Event('input', { bubbles: true }));

    // Trigger send via Ctrl+Enter
    urlInput.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Enter', ctrlKey: true }),
    );
    await waitFor(
      () => responseViewer.querySelector('[data-role="status-badge"]')?.textContent === '200 OK',
    );

    const echoed = JSON.parse(responseViewer.querySelector('[data-role="body-output"]').textContent);
    assert.equal(echoed.url, '/orders?page=1');
    assert.equal(echoed.cookie, 'sid=token-99');

    // History item recorded in sidebar
    assert.equal(sidebar.querySelectorAll('[data-role="select-history"]').length, 1);

    // Trigger Ctrl+S to open Save modal and save into a new collection
    document.body.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 's', ctrlKey: true }),
    );
    const saveModal = mount.querySelector('[data-role="save-modal"]');
    assert.equal(saveModal.hidden, false);

    mount.querySelector('[data-role="save-request-name"]').value = 'List Orders';
    mount.querySelector('[data-role="save-new-collection-name"]').value = 'Orders';
    mount.querySelector('[data-role="save-modal-confirm"]').click();
    await waitFor(
      () => saveModal.hidden === true && sidebar.querySelectorAll('[data-role="select-request"]').length === 1,
    );

    // Reload saved request cleanly
    sidebar.querySelector('[data-role="select-request"]').click();
    assert.equal(requestBar.url, '{{base}}/orders?page=1');
  });

  it('handles /, Ctrl+K, and layered Escape dismissal shortcuts properly', async () => {
    const mount = buildAppMount();
    const api = createApiClient((url, init) => fetch(`${serverUrl}${url}`, init));
    controller = createAppController({ root: document, api });
    await controller.init();

    const envBar = mount.querySelector('#env-bar');
    const sidebar = mount.querySelector('#collection-sidebar');
    const requestBar = mount.querySelector('#request-bar');
    const urlInput = requestBar.querySelector('[data-role="url"]');
    const filterInput = sidebar.querySelector('[data-role="filter"]');

    // '/' inside URL input must NOT steal focus
    urlInput.focus();
    urlInput.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: '/' }),
    );
    assert.equal(document.activeElement, urlInput);

    // '/' outside inputs focuses filter input
    document.body.focus();
    document.body.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: '/' }),
    );
    assert.equal(document.activeElement, filterInput);

    // Ctrl+K works even when focused inside URL input
    urlInput.focus();
    urlInput.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'k', ctrlKey: true }),
    );
    assert.equal(document.activeElement, filterInput);

    // Set filter and open save modal -> first Escape closes modal, second Escape clears filter
    filterInput.value = 'orders';
    filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    controller.openSaveModal();
    assert.equal(controller.state.saveModalOpen, true);

    document.body.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' }),
    );
    assert.equal(controller.state.saveModalOpen, false);
    assert.equal(sidebar.filter, 'orders');

    // Open env drawer -> Escape closes drawer before clearing filter
    envBar.setEnvironments([{ name: 'local', variables: [] }], 'local');
    envBar.querySelector('[data-role="toggle-drawer"]').click();
    assert.equal(envBar.drawerOpen, true);

    document.body.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' }),
    );
    assert.equal(envBar.drawerOpen, false);
    assert.equal(sidebar.filter, 'orders');

    // Final Escape clears sidebar filter
    document.body.dispatchEvent(
      Object.assign(new Event('keydown', { bubbles: true }), { key: 'Escape' }),
    );
    assert.equal(sidebar.filter, '');
  });
});
