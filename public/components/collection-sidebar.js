import { cloneValue, el } from '../lib/dom.js';

export class CollectionSidebar extends HTMLElement {
  constructor() {
    super();
    this._collections = [];
    this._history = [];
    this._activeRequestId = '';
    this._filter = '';
    this._creatingCollection = false;
    this._connected = false;
  }

  connectedCallback() {
    this._connected = true;
    this.render();
  }

  setData({ collections, history, activeRequestId, filter } = {}) {
    if (collections !== undefined) {
      this._collections = Array.isArray(collections) ? cloneValue(collections) : [];
    }
    if (history !== undefined) {
      this._history = Array.isArray(history) ? cloneValue(history) : [];
    }
    if (activeRequestId !== undefined) {
      this._activeRequestId = activeRequestId || '';
    }
    if (filter !== undefined) {
      this._filter = String(filter ?? '');
    }
    if (this._connected) {
      this._renderLists();
      const filterInput = this.querySelector('[data-role="filter"]');
      if (filterInput && filterInput.value !== this._filter) {
        filterInput.value = this._filter;
      }
    }
  }

  get filter() {
    return this._filter;
  }

  set filter(val) {
    this._filter = val === undefined || val === null ? '' : String(val);
    if (this._connected) {
      const filterInput = this.querySelector('[data-role="filter"]');
      if (filterInput && filterInput.value !== this._filter) {
        filterInput.value = this._filter;
      }
      this._renderLists();
    }
  }

  focusFilter() {
    const input = this.querySelector('[data-role="filter"]');
    input?.focus?.();
    input?.select?.();
  }

  clearFilter() {
    this.filter = '';
  }

  _matchesFilter(text) {
    const q = this._filter.trim().toLowerCase();
    if (!q) {
      return true;
    }
    return String(text ?? '').toLowerCase().includes(q);
  }

  _submitNewCollection(inputEl) {
    const name = inputEl?.value?.trim() || '';
    if (!name) {
      return;
    }
    this._creatingCollection = false;
    this._renderLists();
    this.dispatchEvent(
      new CustomEvent('collection-create', {
        bubbles: true,
        detail: { name },
      }),
    );
  }

  _buildCollectionsSection() {
    const filteredCollections = this._collections
      .map((col) => {
        const colMatches =
          this._matchesFilter(col.name) || this._matchesFilter(col.folder);
        const matchingRequests = (col.requests || []).filter(
          (req) =>
            colMatches ||
            this._matchesFilter(req.name) ||
            this._matchesFilter(req.url) ||
            this._matchesFilter(req.method),
        );
        if (!colMatches && matchingRequests.length === 0) {
          return null;
        }
        return {
          ...col,
          requests: colMatches && !this._filter.trim() ? col.requests || [] : matchingRequests,
        };
      })
      .filter(Boolean);

    const nodes = [
      el(
        'div',
        { className: 'sidebar-section-header' },
        el('span', { textContent: `Collections (${this._collections.length})` }),
        el(
          'div',
          { className: 'sidebar-actions' },
          el('button', {
            type: 'button',
            className: 'btn-xs btn-accent',
            'data-role': 'save-request',
            title: 'Save active request (Ctrl/Cmd+S)',
            textContent: 'Save',
            onClick: () =>
              this.dispatchEvent(new CustomEvent('request-save-trigger', { bubbles: true })),
          }),
          el('button', {
            type: 'button',
            className: 'btn-xs',
            'data-role': 'new-collection',
            textContent: '+ Col',
            onClick: () => {
              this._creatingCollection = !this._creatingCollection;
              this._renderLists();
              if (this._creatingCollection) {
                this.querySelector('[data-role="new-collection-name"]')?.focus?.();
              }
            },
          }),
        ),
      ),
    ];

    if (this._creatingCollection) {
      let inputRef = null;
      inputRef = el('input', {
        type: 'text',
        'data-role': 'new-collection-name',
        'aria-label': 'New collection name',
        placeholder: 'Collection name...',
        onKeydown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            this._submitNewCollection(inputRef);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this._creatingCollection = false;
            this._renderLists();
          }
        },
      });

      nodes.push(
        el(
          'div',
          { className: 'sidebar-inline-form' },
          inputRef,
          el('button', {
            type: 'button',
            className: 'btn-xs btn-accent',
            'data-role': 'confirm-new-collection',
            textContent: 'Add',
            onClick: () => this._submitNewCollection(inputRef),
          }),
        ),
      );
    }

    if (filteredCollections.length === 0) {
      nodes.push(
        el('div', {
          className: 'sidebar-empty',
          textContent: this._filter.trim()
            ? 'No matching collections.'
            : 'No collections yet. Click "+ Col" to create one.',
        }),
      );
      return el('section', { className: 'sidebar-section', 'data-section': 'collections' }, ...nodes);
    }

    for (const col of filteredCollections) {
      const reqItems = (col.requests || []).map((req) =>
        el(
          'div',
          {
            className: `sidebar-item${req.id === this._activeRequestId ? ' is-active' : ''}`,
            dataset: { collectionId: col.id, requestId: req.id },
          },
          el(
            'button',
            {
              type: 'button',
              className: 'sidebar-item-btn',
              'data-role': 'select-request',
              onClick: () =>
                this.dispatchEvent(
                  new CustomEvent('request-select', {
                    bubbles: true,
                    detail: { collectionId: col.id, request: cloneValue(req) },
                  }),
                ),
            },
            el('span', {
              className: `method-badge method-${req.method || 'GET'}`,
              textContent: req.method || 'GET',
            }),
            el('span', { className: 'sidebar-item-label', textContent: req.name || req.url }),
          ),
          el(
            'div',
            { className: 'sidebar-actions' },
            el('button', {
              type: 'button',
              className: 'btn-xs',
              'data-role': 'duplicate-request',
              title: 'Duplicate request',
              textContent: 'dup',
              onClick: () =>
                this.dispatchEvent(
                  new CustomEvent('request-duplicate', {
                    bubbles: true,
                    detail: { collectionId: col.id, requestId: req.id },
                  }),
                ),
            }),
            el('button', {
              type: 'button',
              className: 'btn-xs btn-danger',
              'data-role': 'delete-request',
              title: 'Delete request',
              textContent: '×',
              onClick: () =>
                this.dispatchEvent(
                  new CustomEvent('request-delete', {
                    bubbles: true,
                    detail: { collectionId: col.id, requestId: req.id },
                  }),
                ),
            }),
          ),
        ),
      );

      nodes.push(
        el(
          'div',
          { className: 'collection-group', dataset: { collectionId: col.id } },
          el(
            'div',
            { className: 'collection-header' },
            el('span', {
              className: 'collection-title',
              textContent: col.folder ? `${col.folder} / ${col.name}` : col.name,
            }),
            el(
              'div',
              { className: 'sidebar-actions' },
              el('button', {
                type: 'button',
                className: 'btn-xs',
                'data-role': 'duplicate-collection',
                title: 'Duplicate collection',
                textContent: 'dup',
                onClick: () =>
                  this.dispatchEvent(
                    new CustomEvent('collection-duplicate', {
                      bubbles: true,
                      detail: { collectionId: col.id },
                    }),
                  ),
              }),
              el('button', {
                type: 'button',
                className: 'btn-xs btn-danger',
                'data-role': 'delete-collection',
                title: 'Delete collection',
                textContent: '×',
                onClick: () =>
                  this.dispatchEvent(
                    new CustomEvent('collection-delete', {
                      bubbles: true,
                      detail: { collectionId: col.id },
                    }),
                  ),
              }),
            ),
          ),
          ...(reqItems.length > 0
            ? reqItems
            : [el('div', { className: 'sidebar-empty', textContent: 'Empty collection' })]),
        ),
      );
    }

    return el('section', { className: 'sidebar-section', 'data-section': 'collections' }, ...nodes);
  }

  _buildHistorySection() {
    const filteredHistory = this._history.filter(
      (entry) =>
        this._matchesFilter(entry.method) ||
        this._matchesFilter(entry.url) ||
        this._matchesFilter(entry.resolvedUrl) ||
        this._matchesFilter(entry.status),
    );

    const nodes = [
      el(
        'div',
        { className: 'sidebar-section-header' },
        el('span', { textContent: `History (${this._history.length})` }),
        el('button', {
          type: 'button',
          className: 'btn-xs btn-danger',
          'data-role': 'clear-history',
          disabled: this._history.length === 0,
          textContent: 'Clear',
          onClick: () => this.dispatchEvent(new CustomEvent('history-clear', { bubbles: true })),
        }),
      ),
    ];

    if (filteredHistory.length === 0) {
      nodes.push(
        el('div', {
          className: 'sidebar-empty',
          textContent: this._filter.trim() ? 'No matching history.' : 'No request history yet.',
        }),
      );
    } else {
      for (const entry of filteredHistory) {
        nodes.push(
          el(
            'div',
            { className: 'sidebar-item', dataset: { historyId: entry.id || '' } },
            el(
              'button',
              {
                type: 'button',
                className: 'sidebar-item-btn',
                'data-role': 'select-history',
                onClick: () =>
                  this.dispatchEvent(
                    new CustomEvent('history-select', {
                      bubbles: true,
                      detail: { entry: cloneValue(entry) },
                    }),
                  ),
              },
              el('span', {
                className: `method-badge method-${entry.method || 'GET'}`,
                textContent: entry.method || 'GET',
              }),
              el('span', {
                className: 'sidebar-item-label',
                title: entry.url,
                textContent: entry.url || '(no url)',
              }),
            ),
            el('span', {
              className: 'response-meta',
              textContent: entry.status ? `${entry.status}` : 'ERR',
            }),
          ),
        );
      }
    }

    return el('section', { className: 'sidebar-section', 'data-section': 'history' }, ...nodes);
  }

  _renderLists() {
    const scrollArea = this.querySelector('.sidebar-scroll');
    if (!scrollArea) {
      this.render();
      return;
    }
    scrollArea.replaceChildren(this._buildCollectionsSection(), this._buildHistorySection());
  }

  render() {
    const searchBar = el(
      'div',
      { className: 'sidebar-search' },
      el('input', {
        type: 'text',
        'data-role': 'filter',
        'aria-label': 'Filter collections and history',
        placeholder: 'Filter (Ctrl+K or /)',
        value: this._filter,
        onInput: (e) => {
          this._filter = e.target.value;
          this._renderLists();
        },
        onKeydown: (e) => {
          if (e.key === 'Escape' && this._filter) {
            e.preventDefault();
            this.clearFilter();
          }
        },
      }),
      el('button', {
        type: 'button',
        className: 'btn-xs',
        'data-role': 'clear-filter',
        title: 'Clear filter',
        textContent: '×',
        onClick: () => this.clearFilter(),
      }),
    );

    const scrollArea = el(
      'div',
      { className: 'sidebar-scroll' },
      this._buildCollectionsSection(),
      this._buildHistorySection(),
    );

    this.replaceChildren(searchBar, scrollArea);
  }
}

if (!customElements.get('collection-sidebar')) {
  customElements.define('collection-sidebar', CollectionSidebar);
}
