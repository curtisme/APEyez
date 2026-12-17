import { el } from '../lib/dom.js';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export class RequestBar extends HTMLElement {
  constructor() {
    super();
    this._method = 'GET';
    this._url = '';
    this._ignoreUntrustedCerts = false;
    this._loading = false;
    this._connected = false;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  get method() {
    return this._method;
  }

  set method(val) {
    const next = HTTP_METHODS.includes(String(val).toUpperCase())
      ? String(val).toUpperCase()
      : 'GET';
    this._method = next;
    if (this._connected) {
      this._syncControls();
    }
  }

  get url() {
    return this._url;
  }

  set url(val) {
    this._url = val === undefined || val === null ? '' : String(val);
    if (this._connected) {
      this._syncControls();
    }
  }

  get ignoreUntrustedCerts() {
    return this._ignoreUntrustedCerts;
  }

  set ignoreUntrustedCerts(val) {
    this._ignoreUntrustedCerts = Boolean(val);
    if (this._connected) {
      this._syncControls();
    }
  }

  get loading() {
    return this._loading;
  }

  set loading(val) {
    this._loading = Boolean(val);
    if (this._connected) {
      this._syncControls();
    }
  }

  setState(next = {}) {
    if (next.method !== undefined) {
      const m = String(next.method).toUpperCase();
      this._method = HTTP_METHODS.includes(m) ? m : 'GET';
    }
    if (next.url !== undefined) {
      this._url = next.url === null ? '' : String(next.url);
    }
    if (next.ignoreUntrustedCerts !== undefined) {
      this._ignoreUntrustedCerts = Boolean(next.ignoreUntrustedCerts);
    }
    if (next.loading !== undefined) {
      this._loading = Boolean(next.loading);
    }
    if (this._connected) {
      this._syncControls();
    }
  }

  focusUrl() {
    this.querySelector('[data-role="url"]')?.focus?.();
  }

  _emitChange() {
    this.dispatchEvent(
      new CustomEvent('request-bar-change', {
        bubbles: true,
        detail: {
          method: this._method,
          url: this._url,
          ignoreUntrustedCerts: this._ignoreUntrustedCerts,
        },
      }),
    );
  }

  triggerSend() {
    if (this._loading) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent('request-send', {
        bubbles: true,
        detail: {
          method: this._method,
          url: this._url,
          ignoreUntrustedCerts: this._ignoreUntrustedCerts,
        },
      }),
    );
  }

  _syncControls() {
    const methodEl = this.querySelector('[data-role="method"]');
    const urlEl = this.querySelector('[data-role="url"]');
    const sslEl = this.querySelector('[data-role="ssl-toggle"]');
    const sslLabelEl = this.querySelector('.ssl-toggle');
    const sendBtn = this.querySelector('[data-role="send"]');
    const spinnerEl = this.querySelector('[data-role="spinner"]');

    if (!methodEl) {
      this.render();
      return;
    }

    if (methodEl.value !== this._method) {
      methodEl.value = this._method;
    }
    if (urlEl && urlEl.value !== this._url) {
      urlEl.value = this._url;
    }
    if (sslEl) {
      sslEl.checked = this._ignoreUntrustedCerts;
    }
    if (sslLabelEl) {
      sslLabelEl.classList.toggle('is-enabled', this._ignoreUntrustedCerts);
    }
    if (sendBtn) {
      sendBtn.disabled = this._loading;
      sendBtn.textContent = this._loading ? 'Sending...' : 'Send';
    }
    if (spinnerEl) {
      spinnerEl.hidden = !this._loading;
    }
  }

  render() {
    const methodSelect = el(
      'select',
      {
        className: 'request-bar-method',
        'data-role': 'method',
        'aria-label': 'HTTP method',
        value: this._method,
        onChange: (e) => {
          this._method = e.target.value;
          this._emitChange();
        },
      },
      ...HTTP_METHODS.map((m) => el('option', { value: m, textContent: m })),
    );

    const urlInput = el('input', {
      type: 'text',
      className: 'request-bar-url',
      'data-role': 'url',
      'aria-label': 'Request URL',
      placeholder: 'https://api.example.com/v1/resource or {{baseUrl}}/path',
      value: this._url,
      onInput: (e) => {
        this._url = e.target.value;
        this._emitChange();
      },
      onKeydown: (e) => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          this.triggerSend();
        }
      },
    });

    const sslCheckbox = el('input', {
      type: 'checkbox',
      'data-role': 'ssl-toggle',
      checked: this._ignoreUntrustedCerts,
      onChange: (e) => {
        this._ignoreUntrustedCerts = Boolean(e.target.checked);
        e.target.closest?.('.ssl-toggle')?.classList?.toggle?.('is-enabled', this._ignoreUntrustedCerts);
        this._emitChange();
      },
    });

    const sslLabel = el(
      'label',
      {
        className: `ssl-toggle${this._ignoreUntrustedCerts ? ' is-enabled' : ''}`,
        title: 'Skip TLS certificate verification for HTTPS requests (rejectUnauthorized: false)',
      },
      sslCheckbox,
      el('span', { textContent: 'Ignore Untrusted SSL' }),
    );

    const spinner = el('span', {
      className: 'request-spinner',
      'data-role': 'spinner',
      'aria-live': 'polite',
      hidden: !this._loading,
      textContent: '[...]',
    });

    const sendButton = el('button', {
      type: 'button',
      className: 'request-send-btn',
      'data-role': 'send',
      disabled: this._loading,
      textContent: this._loading ? 'Sending...' : 'Send',
      onClick: () => this.triggerSend(),
    });

    this.replaceChildren(
      el(
        'div',
        { className: 'request-bar-row' },
        methodSelect,
        urlInput,
        sslLabel,
        spinner,
        sendButton,
      ),
    );
  }
}

if (!customElements.get('request-bar')) {
  customElements.define('request-bar', RequestBar);
}
