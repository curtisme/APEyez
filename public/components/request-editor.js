import { cloneValue, el, handleTabBarKeydown } from '../lib/dom.js';
import './kv-editor.js';

const TABS = ['params', 'headers', 'body'];
const BODY_MODES = [
  { value: 'none', label: 'None' },
  { value: 'json', label: 'JSON' },
  { value: 'text', label: 'Text' },
  { value: 'form', label: 'Form URL-Encoded' },
];

export class RequestEditor extends HTMLElement {
  constructor() {
    super();
    this._activeTab = 'params';
    this._params = [];
    this._headers = [];
    this._bodyMode = 'none';
    this._body = '';
    this._bodyError = '';
    this._connected = false;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  get activeTab() {
    return this._activeTab;
  }

  set activeTab(tab) {
    this.setActiveTab(tab);
  }

  get params() {
    return cloneValue(this._params);
  }

  set params(val) {
    this._params = Array.isArray(val) ? cloneValue(val) : [];
    if (this._connected) {
      const kv = this.querySelector('kv-editor[data-section="params"]');
      if (kv) {
        kv.rows = this._params;
        this._updateTabBadges();
      } else {
        this.render();
      }
    }
  }

  get headers() {
    return cloneValue(this._headers);
  }

  set headers(val) {
    this._headers = Array.isArray(val) ? cloneValue(val) : [];
    if (this._connected) {
      const kv = this.querySelector('kv-editor[data-section="headers"]');
      if (kv) {
        kv.rows = this._headers;
        this._updateTabBadges();
      } else {
        this.render();
      }
    }
  }

  get bodyMode() {
    return this._bodyMode;
  }

  set bodyMode(mode) {
    const allowed = new Set(BODY_MODES.map((m) => m.value));
    const normalized = String(mode ?? 'none').toLowerCase();
    this._bodyMode = allowed.has(normalized) ? normalized : 'none';
    this._bodyError = '';
    if (this._connected) {
      this.render();
    }
  }

  get body() {
    return this._body;
  }

  set body(val) {
    this._body = val === undefined || val === null ? '' : String(val);
    this._bodyError = '';
    if (this._connected) {
      const textarea = this.querySelector('[data-role="body-input"]');
      if (textarea) {
        textarea.value = this._body;
        this._syncErrorBanner();
      } else {
        this.render();
      }
    }
  }

  getState() {
    return {
      params: this.params,
      headers: this.headers,
      bodyMode: this._bodyMode,
      body: this._body,
    };
  }

  setState(next = {}) {
    if (next.params !== undefined) {
      this._params = Array.isArray(next.params) ? cloneValue(next.params) : [];
    }
    if (next.headers !== undefined) {
      this._headers = Array.isArray(next.headers) ? cloneValue(next.headers) : [];
    }
    if (next.bodyMode !== undefined) {
      const allowed = new Set(BODY_MODES.map((m) => m.value));
      const normalized = String(next.bodyMode ?? 'none').toLowerCase();
      this._bodyMode = allowed.has(normalized) ? normalized : 'none';
    }
    if (next.body !== undefined) {
      this._body = next.body === null ? '' : String(next.body);
    }
    if (next.activeTab !== undefined && TABS.includes(next.activeTab)) {
      this._activeTab = next.activeTab;
    }
    this._bodyError = '';
    if (this._connected) {
      this.render();
    }
  }

  setActiveTab(tab) {
    if (!TABS.includes(tab) || tab === this._activeTab) {
      return;
    }
    this._activeTab = tab;
    if (this._connected) {
      this._syncTabVisibility();
    }
  }

  validateBody() {
    if (this._bodyMode !== 'json' || !this._body.trim()) {
      this._bodyError = '';
      this._syncErrorBanner();
      return { valid: true, error: '' };
    }

    try {
      JSON.parse(this._body);
      this._bodyError = '';
      this._syncErrorBanner();
      return { valid: true, error: '' };
    } catch (err) {
      this._bodyError = `Invalid JSON: ${err.message}`;
      this._syncErrorBanner();
      return { valid: false, error: this._bodyError };
    }
  }

  prettifyJson() {
    if (this._bodyMode !== 'json') {
      return false;
    }
    if (!this._body.trim()) {
      this._bodyError = '';
      this._syncErrorBanner();
      return true;
    }

    try {
      const parsed = JSON.parse(this._body);
      this._body = JSON.stringify(parsed, null, 2);
      this._bodyError = '';
      const textarea = this.querySelector('[data-role="body-input"]');
      if (textarea) {
        textarea.value = this._body;
      }
      this._syncErrorBanner();
      this._emitChange();
      return true;
    } catch (err) {
      this._bodyError = `Invalid JSON: ${err.message}`;
      this._syncErrorBanner();
      return false;
    }
  }

  _emitChange() {
    this.dispatchEvent(
      new CustomEvent('request-editor-change', {
        bubbles: true,
        detail: this.getState(),
      }),
    );
  }

  _tabLabel(tab) {
    if (tab === 'params') {
      const count = this._params.filter((p) => p.enabled !== false && p.key?.trim()).length;
      return count > 0 ? `Params (${count})` : 'Params';
    }
    if (tab === 'headers') {
      const count = this._headers.filter((h) => h.enabled !== false && h.key?.trim()).length;
      return count > 0 ? `Headers (${count})` : 'Headers';
    }
    return this._bodyMode !== 'none' ? `Body (${this._bodyMode.toUpperCase()})` : 'Body';
  }

  _updateTabBadges() {
    for (const tab of TABS) {
      const btn = this.querySelector(`[role="tab"][data-tab="${tab}"]`);
      if (btn) {
        btn.textContent = this._tabLabel(tab);
      }
    }
  }

  _syncTabVisibility() {
    for (const tab of TABS) {
      const btn = this.querySelector(`[role="tab"][data-tab="${tab}"]`);
      const panel = this.querySelector(`[role="tabpanel"][data-panel="${tab}"]`);
      const active = tab === this._activeTab;
      if (btn) {
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.tabIndex = active ? 0 : -1;
      }
      if (panel) {
        panel.hidden = !active;
      }
    }
  }

  _syncErrorBanner() {
    const banner = this.querySelector('[data-role="body-error"]');
    if (!banner) {
      return;
    }
    banner.hidden = !this._bodyError;
    banner.textContent = this._bodyError;
  }

  render() {
    const tabBar = el(
      'div',
      { className: 'tab-bar' },
      el(
        'div',
        {
          className: 'tab-list',
          role: 'tablist',
          'aria-label': 'Request sections',
          onKeydown: (e) => handleTabBarKeydown(e, TABS, (next) => this.setActiveTab(next)),
        },
        ...TABS.map((tab) => {
          const active = tab === this._activeTab;
          return el('button', {
            type: 'button',
            className: 'tab-btn',
            role: 'tab',
            'data-tab': tab,
            'aria-selected': active ? 'true' : 'false',
            tabIndex: active ? 0 : -1,
            textContent: this._tabLabel(tab),
            onClick: () => this.setActiveTab(tab),
          });
        }),
      ),
    );

    const paramsEditor = el('kv-editor', {
      'data-section': 'params',
      label: 'Query Params',
      'key-placeholder': 'param',
      'value-placeholder': 'value',
      on: {
        'kv-change': (e) => {
          e.stopPropagation();
          this._params = cloneValue(e.detail.rows);
          this._updateTabBadges();
          this._emitChange();
        },
      },
    });
    paramsEditor.rows = this._params;

    const headersEditor = el('kv-editor', {
      'data-section': 'headers',
      label: 'Headers',
      'key-placeholder': 'Header (e.g. Cookie)',
      'value-placeholder': 'value',
      suggestions: 'Cookie,Authorization,Content-Type,Accept,User-Agent,X-Requested-With',
      hint: 'Cookies are sent only when explicitly configured as a Cookie header.',
      on: {
        'kv-change': (e) => {
          e.stopPropagation();
          this._headers = cloneValue(e.detail.rows);
          this._updateTabBadges();
          this._emitChange();
        },
      },
    });
    headersEditor.rows = this._headers;

    const paramsPanel = el(
      'div',
      {
        className: 'tab-panel',
        role: 'tabpanel',
        'data-panel': 'params',
        hidden: this._activeTab !== 'params',
      },
      paramsEditor,
    );

    const headersPanel = el(
      'div',
      {
        className: 'tab-panel',
        role: 'tabpanel',
        'data-panel': 'headers',
        hidden: this._activeTab !== 'headers',
      },
      headersEditor,
    );

    const bodyModeSelect = el(
      'select',
      {
        'data-role': 'body-mode',
        'aria-label': 'Body mode',
        value: this._bodyMode,
        onChange: (e) => {
          this._bodyMode = e.target.value;
          this._bodyError = '';
          this.render();
          this._emitChange();
        },
      },
      ...BODY_MODES.map((m) => el('option', { value: m.value, textContent: m.label })),
    );

    const bodyToolbar = el(
      'div',
      { className: 'body-toolbar' },
      el('div', {}, bodyModeSelect),
      this._bodyMode === 'json'
        ? el('button', {
            type: 'button',
            className: 'btn-xs',
            'data-role': 'prettify',
            textContent: 'Prettify JSON',
            onClick: () => this.prettifyJson(),
          })
        : null,
    );

    const bodyPlaceholder =
      this._bodyMode === 'json'
        ? '{\n  "key": "value"\n}'
        : this._bodyMode === 'form'
          ? 'key1=value1&key2=value2'
          : 'Raw request body text';

    const bodyContent =
      this._bodyMode === 'none'
        ? el('div', {
            className: 'empty-state',
            textContent: 'No body will be sent with this request.',
          })
        : el('textarea', {
            className: 'body-textarea',
            'data-role': 'body-input',
            'aria-label': 'Request body',
            placeholder: bodyPlaceholder,
            value: this._body,
            onInput: (e) => {
              this._body = e.target.value;
              if (this._bodyError) {
                this._bodyError = '';
                this._syncErrorBanner();
              }
              this._emitChange();
            },
          });

    const bodyErrorBanner = el('div', {
      className: 'validation-banner',
      'data-role': 'body-error',
      role: 'alert',
      hidden: !this._bodyError,
      textContent: this._bodyError,
    });

    const bodyPanel = el(
      'div',
      {
        className: 'tab-panel',
        role: 'tabpanel',
        'data-panel': 'body',
        hidden: this._activeTab !== 'body',
      },
      bodyToolbar,
      bodyContent,
      bodyErrorBanner,
    );

    this.replaceChildren(tabBar, paramsPanel, headersPanel, bodyPanel);
  }
}

if (!customElements.get('request-editor')) {
  customElements.define('request-editor', RequestEditor);
}
