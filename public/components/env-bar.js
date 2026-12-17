import { cloneValue, el } from '../lib/dom.js';
import './kv-editor.js';

export class EnvBar extends HTMLElement {
  constructor() {
    super();
    this._environments = [];
    this._activeName = '';
    this._drawerOpen = false;
    this._creatingEnv = false;
    this._connected = false;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  get activeEnvironment() {
    return this._activeName;
  }

  get drawerOpen() {
    return this._drawerOpen;
  }

  setEnvironments(environments = [], activeName = this._activeName) {
    this._environments = Array.isArray(environments) ? cloneValue(environments) : [];
    const exists = this._environments.some((e) => e.name === activeName);
    this._activeName = exists ? activeName : '';
    if (!this._activeName) {
      this._drawerOpen = false;
    }
    if (this._connected) {
      this.render();
    }
  }

  closeDrawer() {
    if (!this._drawerOpen && !this._creatingEnv) {
      return false;
    }
    this._drawerOpen = false;
    this._creatingEnv = false;
    if (this._connected) {
      this.render();
    }
    return true;
  }

  _activeEnvObject() {
    return this._environments.find((e) => e.name === this._activeName) || null;
  }

  _submitNewEnv(inputEl) {
    const name = inputEl?.value?.trim() || '';
    if (!name) {
      return;
    }
    this._creatingEnv = false;
    this.dispatchEvent(
      new CustomEvent('env-create', {
        bubbles: true,
        detail: { name },
      }),
    );
  }

  render() {
    const activeEnv = this._activeEnvObject();

    const envSelect = el(
      'select',
      {
        'data-role': 'env-select',
        'aria-label': 'Active environment',
        value: this._activeName,
        onChange: (e) => {
          this._activeName = e.target.value;
          if (!this._activeName) {
            this._drawerOpen = false;
          }
          this.render();
          this.dispatchEvent(
            new CustomEvent('env-select', {
              bubbles: true,
              detail: { name: this._activeName },
            }),
          );
        },
      },
      el('option', { value: '', textContent: 'No Environment' }),
      ...this._environments.map((env) => el('option', { value: env.name, textContent: env.name })),
    );

    const controls = [
      el('label', { className: 'response-meta', textContent: 'ENV:' }),
      envSelect,
      el('button', {
        type: 'button',
        className: 'btn-xs',
        'data-role': 'toggle-drawer',
        disabled: !activeEnv,
        textContent: this._drawerOpen ? 'Close Vars' : 'Edit Vars',
        onClick: () => {
          if (!activeEnv) return;
          this._drawerOpen = !this._drawerOpen;
          this.render();
        },
      }),
      el('button', {
        type: 'button',
        className: 'btn-xs',
        'data-role': 'new-env',
        textContent: '+ Env',
        onClick: () => {
          this._creatingEnv = !this._creatingEnv;
          this.render();
          if (this._creatingEnv) {
            this.querySelector('[data-role="new-env-name"]')?.focus?.();
          }
        },
      }),
    ];

    if (this._creatingEnv) {
      let inputRef = null;
      inputRef = el('input', {
        type: 'text',
        'data-role': 'new-env-name',
        'aria-label': 'New environment name',
        placeholder: 'local / staging',
        onKeydown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            this._submitNewEnv(inputRef);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this._creatingEnv = false;
            this.render();
          }
        },
      });
      controls.push(
        el(
          'div',
          { className: 'env-create-form' },
          inputRef,
          el('button', {
            type: 'button',
            className: 'btn-xs btn-accent',
            'data-role': 'confirm-new-env',
            textContent: 'Create',
            onClick: () => this._submitNewEnv(inputRef),
          }),
        ),
      );
    }

    const barRow = el(
      'div',
      { className: 'env-bar-row' },
      el(
        'div',
        { className: 'env-brand' },
        el('span', { textContent: 'APEyez' }),
        el('span', { className: 'env-brand-tag', textContent: '127.0.0.1 // TERMINAL HTTP' }),
      ),
      el('div', { className: 'env-controls' }, ...controls),
    );

    const children = [barRow];

    if (this._drawerOpen && activeEnv) {
      const kvEditor = el('kv-editor', {
        'data-role': 'env-kv',
        label: `Environment: ${activeEnv.name}`,
        'key-placeholder': 'VAR_NAME',
        'value-placeholder': 'value',
        delimiter: '=',
        on: {
          'kv-change': (e) => {
            e.stopPropagation();
          },
        },
      });
      kvEditor.rows = cloneValue(activeEnv.variables || []);

      children.push(
        el(
          'div',
          {
            className: 'env-drawer',
            'data-role': 'env-drawer',
            onKeydown: (e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                this.closeDrawer();
              }
            },
          },
          el(
            'div',
            { className: 'env-drawer-header' },
            el('span', {
              className: 'kv-title',
              textContent: `Editing Variables for "${activeEnv.name}" ({{VAR_NAME}})`,
            }),
            el(
              'div',
              { className: 'env-drawer-actions' },
              el('button', {
                type: 'button',
                className: 'btn-xs btn-accent',
                'data-role': 'save-env',
                textContent: 'Save Env',
                onClick: () =>
                  this.dispatchEvent(
                    new CustomEvent('env-save', {
                      bubbles: true,
                      detail: {
                        name: activeEnv.name,
                        variables: kvEditor.rows,
                      },
                    }),
                  ),
              }),
              el('button', {
                type: 'button',
                className: 'btn-xs btn-danger',
                'data-role': 'delete-env',
                textContent: 'Delete Env',
                onClick: () =>
                  this.dispatchEvent(
                    new CustomEvent('env-delete', {
                      bubbles: true,
                      detail: { name: activeEnv.name },
                    }),
                  ),
              }),
              el('button', {
                type: 'button',
                className: 'btn-xs',
                'data-role': 'close-drawer',
                textContent: 'Close',
                onClick: () => this.closeDrawer(),
              }),
            ),
          ),
          kvEditor,
        ),
      );
    }

    this.replaceChildren(...children);
  }
}

if (!customElements.get('env-bar')) {
  customElements.define('env-bar', EnvBar);
}
