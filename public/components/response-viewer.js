import { formatBytes } from '../lib/interpolation.js';
import { el, handleTabBarKeydown } from '../lib/dom.js';

const TABS = ['body', 'headers'];

function statusClassFor(status) {
  if (status >= 200 && status < 300) return 'status-2xx';
  if (status >= 300 && status < 400) return 'status-3xx';
  if (status >= 400 && status < 500) return 'status-4xx';
  if (status >= 500) return 'status-5xx';
  return 'status-err';
}

export class ResponseViewer extends HTMLElement {
  constructor() {
    super();
    this._activeTab = 'body';
    this._bodyFormat = 'pretty';
    this._response = null;
    this._error = null;
    this._loading = false;
    this._copied = false;
    this._copyTimer = null;
    this._connected = false;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  disconnectedCallback() {
    if (this._copyTimer) {
      clearTimeout(this._copyTimer);
      this._copyTimer = null;
    }
  }

  get activeTab() {
    return this._activeTab;
  }

  set activeTab(tab) {
    this.setActiveTab(tab);
  }

  get bodyFormat() {
    return this._bodyFormat;
  }

  set bodyFormat(fmt) {
    this._bodyFormat = fmt === 'raw' ? 'raw' : 'pretty';
    if (this._connected) {
      this.render();
    }
  }

  setLoading(loading) {
    this._loading = Boolean(loading);
    if (this._loading) {
      this._error = null;
    }
    if (this._connected) {
      this.render();
    }
  }

  setError(errorInfo) {
    this._loading = false;
    this._response = null;
    this._error = errorInfo
      ? {
          message: errorInfo.error || errorInfo.message || 'Request failed',
          code: errorInfo.code || '',
          resolvedUrl: errorInfo.resolvedUrl || '',
        }
      : null;
    if (this._connected) {
      this.render();
    }
  }

  setResponse(response) {
    this._loading = false;
    this._error = null;
    this._copied = false;
    this._response = response || null;
    if (this._connected) {
      this.render();
    }
  }

  clear() {
    this._loading = false;
    this._error = null;
    this._response = null;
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

  getFormattedBody() {
    const raw = this._response?.body ?? '';
    if (this._bodyFormat === 'raw' || !raw) {
      return raw;
    }
    try {
      const parsed = JSON.parse(raw);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return raw;
    }
  }

  async copyBody() {
    const text = this.getFormattedBody();
    if (!text) {
      return false;
    }

    try {
      await globalThis.navigator?.clipboard?.writeText?.(text);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }

    this._copied = true;
    const copyBtn = this.querySelector('[data-role="copy-body"]');
    if (copyBtn) {
      copyBtn.textContent = 'Copied!';
    }

    if (this._copyTimer) {
      clearTimeout(this._copyTimer);
    }
    this._copyTimer = setTimeout(() => {
      this._copied = false;
      const btn = this.querySelector('[data-role="copy-body"]');
      if (btn) {
        btn.textContent = 'Copy Body';
      }
    }, 1500);

    this.dispatchEvent(
      new CustomEvent('response-copy', {
        bubbles: true,
        detail: { text },
      }),
    );
    return true;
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

  render() {
    if (this._loading) {
      this.replaceChildren(
        el(
          'div',
          { className: 'response-summary' },
          el('span', { className: 'status-badge', textContent: 'PENDING' }),
          el('span', { className: 'response-meta', textContent: 'Executing request...' }),
        ),
        el(
          'div',
          { className: 'tab-panel' },
          el('div', { className: 'empty-state', textContent: 'Waiting for response...' }),
        ),
      );
      return;
    }

    if (this._error) {
      this.replaceChildren(
        el(
          'div',
          { className: 'response-summary' },
          el('span', {
            className: 'status-badge status-err',
            'data-role': 'status-badge',
            textContent: this._error.code || 'ERROR',
          }),
          this._error.resolvedUrl
            ? el('span', {
                className: 'response-resolved-url',
                textContent: this._error.resolvedUrl,
              })
            : null,
        ),
        el(
          'div',
          { className: 'tab-panel' },
          el('div', {
            className: 'error-state',
            'data-role': 'error-message',
            role: 'alert',
            textContent: this._error.message,
          }),
        ),
      );
      return;
    }

    if (!this._response) {
      this.replaceChildren(
        el(
          'div',
          { className: 'response-summary' },
          el('span', { className: 'response-meta', textContent: 'No response yet' }),
        ),
        el(
          'div',
          { className: 'tab-panel' },
          el('div', {
            className: 'empty-state',
            textContent: 'Send a request (Ctrl/Cmd + Enter) to inspect the response.',
          }),
        ),
      );
      return;
    }

    const { status, statusText, headers = {}, durationMs = 0, sizeBytes = 0, resolvedUrl = '' } =
      this._response;
    const headerEntries = Object.entries(headers || {});

    const summary = el(
      'div',
      { className: 'response-summary' },
      el(
        'div',
        { className: 'response-metrics' },
        el('span', {
          className: `status-badge ${statusClassFor(status)}`,
          'data-role': 'status-badge',
          textContent: statusText ? `${status} ${statusText}` : String(status),
        }),
        el('span', {
          className: 'response-meta',
          'data-role': 'duration',
          textContent: `${durationMs} ms`,
        }),
        el('span', {
          className: 'response-meta',
          'data-role': 'size',
          textContent: formatBytes(sizeBytes),
        }),
      ),
      resolvedUrl
        ? el('div', {
            className: 'response-resolved-url',
            'data-role': 'resolved-url',
            title: resolvedUrl,
            textContent: resolvedUrl,
          })
        : null,
    );

    const tabBar = el(
      'div',
      { className: 'tab-bar' },
      el(
        'div',
        {
          className: 'tab-list',
          role: 'tablist',
          'aria-label': 'Response sections',
          onKeydown: (e) => handleTabBarKeydown(e, TABS, (next) => this.setActiveTab(next)),
        },
        el('button', {
          type: 'button',
          className: 'tab-btn',
          role: 'tab',
          'data-tab': 'body',
          'aria-selected': this._activeTab === 'body' ? 'true' : 'false',
          tabIndex: this._activeTab === 'body' ? 0 : -1,
          textContent: 'Body',
          onClick: () => this.setActiveTab('body'),
        }),
        el('button', {
          type: 'button',
          className: 'tab-btn',
          role: 'tab',
          'data-tab': 'headers',
          'aria-selected': this._activeTab === 'headers' ? 'true' : 'false',
          tabIndex: this._activeTab === 'headers' ? 0 : -1,
          textContent: `Headers (${headerEntries.length})`,
          onClick: () => this.setActiveTab('headers'),
        }),
      ),
      el(
        'div',
        { className: 'kv-actions' },
        el('button', {
          type: 'button',
          className: 'btn-xs',
          'data-role': 'toggle-format',
          textContent: this._bodyFormat === 'pretty' ? 'Raw' : 'Pretty',
          onClick: () => {
            this.bodyFormat = this._bodyFormat === 'pretty' ? 'raw' : 'pretty';
          },
        }),
        el('button', {
          type: 'button',
          className: 'btn-xs',
          'data-role': 'copy-body',
          textContent: this._copied ? 'Copied!' : 'Copy Body',
          onClick: () => this.copyBody(),
        }),
      ),
    );

    const formattedBody = this.getFormattedBody();
    const bodyPanel = el(
      'div',
      {
        className: 'tab-panel',
        role: 'tabpanel',
        'data-panel': 'body',
        hidden: this._activeTab !== 'body',
      },
      formattedBody
        ? el('pre', {
            className: 'response-pre',
            'data-role': 'body-output',
            textContent: formattedBody,
          })
        : el('div', { className: 'empty-state', textContent: '(Empty response body)' }),
    );

    const headersPanel = el(
      'div',
      {
        className: 'tab-panel',
        role: 'tabpanel',
        'data-panel': 'headers',
        hidden: this._activeTab !== 'headers',
      },
      headerEntries.length === 0
        ? el('div', { className: 'empty-state', textContent: 'No response headers.' })
        : el(
            'table',
            { className: 'headers-table', 'data-role': 'headers-table' },
            el(
              'tbody',
              {},
              ...headerEntries.map(([k, v]) =>
                el(
                  'tr',
                  {},
                  el('th', { scope: 'row', textContent: k }),
                  el('td', { textContent: Array.isArray(v) ? v.join(', ') : String(v ?? '') }),
                ),
              ),
            ),
          ),
    );

    this.replaceChildren(summary, tabBar, bodyPanel, headersPanel);
  }
}

if (!customElements.get('response-viewer')) {
  customElements.define('response-viewer', ResponseViewer);
}
