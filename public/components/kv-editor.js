import { parseRawKeyValue, serializeKeyValueToRaw } from '../lib/interpolation.js';
import { cloneValue, el } from '../lib/dom.js';

let kvIdCounter = 0;

export class KvEditor extends HTMLElement {
  static get observedAttributes() {
    return ['label', 'key-placeholder', 'value-placeholder', 'delimiter', 'hint', 'suggestions'];
  }

  constructor() {
    super();
    this._rows = [];
    this._mode = 'kv';
    this._rawText = '';
    this._connected = false;
    this._datalistId = `kv-suggestions-${++kvIdCounter}`;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  attributeChangedCallback() {
    if (this._connected) {
      this.render();
    }
  }

  get rows() {
    return cloneValue(this._rows);
  }

  set rows(value) {
    this._rows = Array.isArray(value)
      ? value.map((r) => ({
          key: r?.key === undefined || r?.key === null ? '' : String(r.key),
          value: r?.value === undefined || r?.value === null ? '' : String(r.value),
          enabled: r?.enabled !== false,
        }))
      : [];
    if (this._mode === 'raw') {
      this._rawText = serializeKeyValueToRaw(this._rows, { delimiter: this.delimiter });
    }
    if (this._connected) {
      this.render();
    }
  }

  get mode() {
    return this._mode;
  }

  set mode(nextMode) {
    const normalized = nextMode === 'raw' ? 'raw' : 'kv';
    if (normalized === this._mode) {
      return;
    }
    this.setMode(normalized, { emit: false });
  }

  get delimiter() {
    return this.getAttribute('delimiter') || ':';
  }

  setMode(nextMode, { emit = true } = {}) {
    const normalized = nextMode === 'raw' ? 'raw' : 'kv';
    if (normalized === this._mode) {
      return;
    }

    if (normalized === 'raw') {
      this._rawText = serializeKeyValueToRaw(this._rows, { delimiter: this.delimiter });
    } else {
      this._rows = parseRawKeyValue(this._rawText, { delimiter: this.delimiter });
    }

    this._mode = normalized;
    if (this._connected) {
      this.render();
    }

    if (emit) {
      this.dispatchEvent(
        new CustomEvent('kv-mode-change', {
          bubbles: true,
          detail: { mode: this._mode },
        }),
      );
      if (normalized === 'kv') {
        this._emitChange();
      }
    }
  }

  addRow(row = { key: '', value: '', enabled: true }) {
    if (this._mode === 'raw') {
      this.setMode('kv', { emit: true });
    }
    this._rows.push({
      key: row.key ?? '',
      value: row.value ?? '',
      enabled: row.enabled !== false,
    });
    this.render();
    const keyInputs = this.querySelectorAll('.kv-row input[data-field="key"]');
    keyInputs[keyInputs.length - 1]?.focus?.();
    this._emitChange();
  }

  removeRow(index) {
    if (index < 0 || index >= this._rows.length) {
      return;
    }
    this._rows.splice(index, 1);
    this.render();
    this._emitChange();
  }

  _emitChange() {
    this.dispatchEvent(
      new CustomEvent('kv-change', {
        bubbles: true,
        detail: {
          rows: this.rows,
          mode: this._mode,
        },
      }),
    );
  }

  _getSuggestions() {
    const attr = this.getAttribute('suggestions');
    if (!attr) {
      return [];
    }
    return attr
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  render() {
    const label = this.getAttribute('label') || 'Entries';
    const keyPlaceholder = this.getAttribute('key-placeholder') || 'Key';
    const valuePlaceholder = this.getAttribute('value-placeholder') || 'Value';
    const hint = this.getAttribute('hint') || '';
    const suggestions = this._getSuggestions();

    const header = el(
      'div',
      { className: 'kv-header' },
      el('span', { className: 'kv-title', textContent: label }),
      el(
        'div',
        { className: 'kv-actions' },
        this._mode === 'kv'
          ? el('button', {
              type: 'button',
              className: 'btn-xs',
              'data-action': 'add',
              textContent: '+ Add Row',
              onClick: () => this.addRow(),
            })
          : null,
        el('button', {
          type: 'button',
          className: 'btn-xs',
          'data-role': 'toggle-mode',
          textContent: this._mode === 'kv' ? 'Raw' : 'Key-Value',
          onClick: () => this.setMode(this._mode === 'kv' ? 'raw' : 'kv', { emit: true }),
        }),
      ),
    );

    const children = [header];

    if (this._mode === 'raw') {
      const placeholder =
        this.delimiter === '='
          ? 'KEY=value\n# DISABLED_KEY=value'
          : 'Key: Value\n# Disabled-Key: Value';
      children.push(
        el('textarea', {
          className: 'kv-raw',
          'data-role': 'raw-input',
          'aria-label': `${label} raw text`,
          placeholder,
          value: this._rawText,
          onInput: (e) => {
            this._rawText = e.target.value;
            this._rows = parseRawKeyValue(this._rawText, { delimiter: this.delimiter });
            this._emitChange();
          },
        }),
      );
    } else {
      const rowNodes = this._rows.map((row, index) => {
        const keyInputProps = {
          type: 'text',
          'data-field': 'key',
          'aria-label': `${label} key ${index + 1}`,
          placeholder: keyPlaceholder,
          value: row.key,
          onInput: (e) => {
            this._rows[index].key = e.target.value;
            this._emitChange();
          },
        };
        if (suggestions.length > 0) {
          keyInputProps.list = this._datalistId;
        }

        const valueInput = el('input', {
          type: 'text',
          'data-field': 'value',
          'aria-label': `${label} value ${index + 1}`,
          placeholder: valuePlaceholder,
          value: row.value,
          onInput: (e) => {
            this._rows[index].value = e.target.value;
            this._emitChange();
          },
          onKeydown: (e) => {
            if (e.key === 'Enter' && index === this._rows.length - 1) {
              e.preventDefault();
              this.addRow();
            }
          },
        });

        return el(
          'div',
          {
            className: `kv-row${row.enabled ? '' : ' is-disabled'}`,
            dataset: { index: String(index) },
          },
          el('input', {
            type: 'checkbox',
            'data-field': 'enabled',
            'aria-label': `Enable ${label} row ${index + 1}`,
            checked: row.enabled,
            onChange: (e) => {
              this._rows[index].enabled = Boolean(e.target.checked);
              const rowEl = e.target.closest?.('.kv-row');
              rowEl?.classList?.toggle?.('is-disabled', !this._rows[index].enabled);
              this._emitChange();
            },
          }),
          el('input', keyInputProps),
          valueInput,
          el('button', {
            type: 'button',
            className: 'btn-xs btn-danger',
            'data-action': 'remove',
            'aria-label': `Remove ${label} row ${index + 1}`,
            title: 'Delete row',
            textContent: '×',
            onClick: () => this.removeRow(index),
          }),
        );
      });

      if (rowNodes.length === 0) {
        rowNodes.push(
          el('div', {
            className: 'kv-hint',
            textContent: `No ${label.toLowerCase()} rows. Click "+ Add Row" or switch to Raw.`,
          }),
        );
      }

      children.push(el('div', { className: 'kv-rows' }, ...rowNodes));

      if (suggestions.length > 0) {
        children.push(
          el(
            'datalist',
            { id: this._datalistId },
            ...suggestions.map((item) => el('option', { value: item })),
          ),
        );
      }
    }

    if (hint) {
      children.push(el('div', { className: 'kv-hint', textContent: hint }));
    }

    this.replaceChildren(...children);
  }
}

if (!customElements.get('kv-editor')) {
  customElements.define('kv-editor', KvEditor);
}
