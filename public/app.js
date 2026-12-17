import './components/kv-editor.js';
import './components/request-bar.js';
import './components/request-editor.js';
import './components/response-viewer.js';
import './components/collection-sidebar.js';
import './components/env-bar.js';
import { formatBytes, mergeQueryParams, parseQueryParams } from './lib/interpolation.js';
import { cloneValue } from './lib/dom.js';

const ENV_STORAGE_KEY = 'apeyez.activeEnvironment';

function isEditableTarget(target) {
  if (!target || target.nodeType !== 1) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return Boolean(target.isContentEditable);
}

function defaultRequestName(request) {
  const method = (request.method || 'GET').toUpperCase();
  const rawUrl = (request.url || '').trim();
  if (!rawUrl) {
    return `${method} Request`;
  }
  const withoutProto = rawUrl.replace(/^[a-zA-Z]+:\/\//, '');
  const trimmed = withoutProto.length > 36 ? `${withoutProto.slice(0, 36)}...` : withoutProto;
  return `${method} ${trimmed}`;
}

export function createApiClient(fetchImpl = globalThis.fetch) {
  async function requestJson(url, options = {}) {
    const init = { ...options };
    if (init.body !== undefined && typeof init.body !== 'string') {
      init.body = JSON.stringify(init.body);
      init.headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
    }

    const res = await fetchImpl(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = data.code || '';
      err.payload = data;
      throw err;
    }
    return data;
  }

  return {
    getCollections: () => requestJson('/api/collections'),
    createCollection: (name) =>
      requestJson('/api/collections', { method: 'POST', body: { name } }),
    duplicateCollection: (id) =>
      requestJson(`/api/collections/${encodeURIComponent(id)}/duplicate`, {
        method: 'POST',
        body: {},
      }),
    deleteCollection: (id) =>
      requestJson(`/api/collections/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    addRequest: (colId, reqData) =>
      requestJson(`/api/collections/${encodeURIComponent(colId)}/requests`, {
        method: 'POST',
        body: reqData,
      }),
    updateRequest: (colId, reqId, reqData) =>
      requestJson(
        `/api/collections/${encodeURIComponent(colId)}/requests/${encodeURIComponent(reqId)}`,
        { method: 'PUT', body: reqData },
      ),
    duplicateRequest: (colId, reqId) =>
      requestJson(
        `/api/collections/${encodeURIComponent(colId)}/requests/${encodeURIComponent(reqId)}/duplicate`,
        { method: 'POST' },
      ),
    deleteRequest: (colId, reqId) =>
      requestJson(
        `/api/collections/${encodeURIComponent(colId)}/requests/${encodeURIComponent(reqId)}`,
        { method: 'DELETE' },
      ),

    getEnvironments: () => requestJson('/api/environments'),
    saveEnvironment: (name, variables) =>
      requestJson(`/api/environments/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: { variables },
      }),
    deleteEnvironment: (name) =>
      requestJson(`/api/environments/${encodeURIComponent(name)}`, { method: 'DELETE' }),

    getHistory: () => requestJson('/api/history'),
    clearHistory: () => requestJson('/api/history', { method: 'DELETE' }),

    sendRequest: (payload) =>
      requestJson('/api/request/send', { method: 'POST', body: payload }),
  };
}

export function createAppController({
  root = globalThis.document,
  api = createApiClient(),
  storage = null,
} = {}) {
  const envBar = root.querySelector('#env-bar');
  const sidebar = root.querySelector('#collection-sidebar');
  const requestBar = root.querySelector('#request-bar');
  const requestEditor = root.querySelector('#request-editor');
  const responseViewer = root.querySelector('#response-viewer');
  const statusEl = root.querySelector('[data-role="status-message"]');

  const saveModal = root.querySelector('[data-role="save-modal"]');
  const saveNameInput = root.querySelector('[data-role="save-request-name"]');
  const saveCollectionSelect = root.querySelector('[data-role="save-collection-select"]');
  const saveNewColWrap = root.querySelector('[data-role="save-new-col-wrap"]');
  const saveNewColInput = root.querySelector('[data-role="save-new-collection-name"]');
  const saveCancelBtn = root.querySelector('[data-role="save-modal-cancel"]');
  const saveConfirmBtn = root.querySelector('[data-role="save-modal-confirm"]');

  const state = {
    collections: [],
    environments: [],
    history: [],
    activeEnvironment: '',
    activeCollectionId: '',
    activeRequestId: '',
    sending: false,
    saveModalOpen: false,
    lastFocusedBeforeModal: null,
    request: {
      name: '',
      method: 'GET',
      url: '',
      params: [],
      headers: [],
      bodyMode: 'none',
      body: '',
      ignoreUntrustedCerts: false,
    },
  };

  function setStatus(message) {
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  function persistActiveEnvironment(name) {
    if (!storage) return;
    try {
      storage.setItem(ENV_STORAGE_KEY, name || '');
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }

  function readPersistedEnvironment() {
    if (!storage) return '';
    try {
      return storage.getItem(ENV_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function renderSidebar() {
    sidebar?.setData({
      collections: state.collections,
      history: state.history,
      activeRequestId: state.activeRequestId,
    });
  }

  function renderEnvBar() {
    envBar?.setEnvironments(state.environments, state.activeEnvironment);
    state.activeEnvironment = envBar?.activeEnvironment ?? state.activeEnvironment;
  }

  function syncEditorViews() {
    requestBar?.setState({
      method: state.request.method,
      url: state.request.url,
      ignoreUntrustedCerts: state.request.ignoreUntrustedCerts,
      loading: state.sending,
    });
    requestEditor?.setState({
      params: state.request.params,
      headers: state.request.headers,
      bodyMode: state.request.bodyMode,
      body: state.request.body,
    });
  }

  function upsertCollectionInState(updatedCollection) {
    const idx = state.collections.findIndex((c) => c.id === updatedCollection.id);
    if (idx === -1) {
      state.collections = [...state.collections, updatedCollection].sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || '')),
      );
    } else {
      const next = [...state.collections];
      next[idx] = updatedCollection;
      state.collections = next;
    }
  }

  function syncNewCollectionFieldVisibility() {
    if (!saveNewColWrap || !saveCollectionSelect) return;
    saveNewColWrap.hidden = saveCollectionSelect.value !== '__new__';
  }

  function openSaveModal() {
    if (!saveModal) return;
    state.lastFocusedBeforeModal = root.activeElement || null;
    state.saveModalOpen = true;

    if (saveNameInput) {
      saveNameInput.value = state.request.name || defaultRequestName(state.request);
    }

    if (saveCollectionSelect) {
      saveCollectionSelect.replaceChildren();
      for (const col of state.collections) {
        const opt = root.createElement('option');
        opt.value = col.id;
        opt.textContent = col.name;
        saveCollectionSelect.appendChild(opt);
      }
      const newOpt = root.createElement('option');
      newOpt.value = '__new__';
      newOpt.textContent = '+ New Collection...';
      saveCollectionSelect.appendChild(newOpt);

      saveCollectionSelect.value =
        state.collections.length > 0 ? state.collections[0].id : '__new__';
    }

    if (saveNewColInput) {
      saveNewColInput.value = state.collections.length === 0 ? 'Default' : '';
    }
    syncNewCollectionFieldVisibility();

    saveModal.hidden = false;
    saveNameInput?.focus?.();
  }

  function closeSaveModal() {
    if (!saveModal || !state.saveModalOpen) return false;
    state.saveModalOpen = false;
    saveModal.hidden = true;
    state.lastFocusedBeforeModal?.focus?.();
    state.lastFocusedBeforeModal = null;
    return true;
  }

  async function confirmSaveModal() {
    const reqName = saveNameInput?.value?.trim() || defaultRequestName(state.request);
    let targetColId = saveCollectionSelect?.value || '__new__';

    try {
      if (targetColId === '__new__') {
        const newColName = saveNewColInput?.value?.trim() || 'Default';
        const { collection } = await api.createCollection(newColName);
        upsertCollectionInState(collection);
        targetColId = collection.id;
      }

      const payload = { ...cloneValue(state.request), name: reqName };
      const { request, collection } = await api.addRequest(targetColId, payload);
      upsertCollectionInState(collection);
      state.activeCollectionId = collection.id;
      state.activeRequestId = request.id;
      state.request.name = request.name;
      renderSidebar();
      closeSaveModal();
      setStatus(`Saved "${request.name}"`);
    } catch (err) {
      setStatus(`Save failed: ${err.message}`);
    }
  }

  async function saveActiveRequest() {
    if (state.activeCollectionId && state.activeRequestId) {
      try {
        const { request, collection } = await api.updateRequest(
          state.activeCollectionId,
          state.activeRequestId,
          { ...cloneValue(state.request), name: state.request.name || defaultRequestName(state.request) },
        );
        upsertCollectionInState(collection);
        state.request.name = request.name;
        renderSidebar();
        setStatus(`Saved "${request.name}"`);
      } catch (err) {
        setStatus(`Save failed: ${err.message}`);
      }
      return;
    }

    openSaveModal();
  }

  async function sendActiveRequest() {
    if (state.sending) {
      return;
    }

    if (state.request.bodyMode === 'json' && requestEditor) {
      const validation = requestEditor.validateBody();
      if (!validation.valid) {
        requestEditor.setActiveTab('body');
        setStatus(validation.error);
        return;
      }
    }

    state.sending = true;
    requestBar && (requestBar.loading = true);
    responseViewer?.setLoading(true);
    setStatus(`Sending ${state.request.method} ${state.request.url || '(empty URL)'}...`);

    try {
      const result = await api.sendRequest({
        method: state.request.method,
        url: state.request.url,
        params: state.request.params,
        headers: state.request.headers,
        bodyMode: state.request.bodyMode,
        body: state.request.body,
        ignoreUntrustedCerts: state.request.ignoreUntrustedCerts,
        environment: state.activeEnvironment,
      });

      responseViewer?.setResponse(result);
      if (result.historyEntry) {
        state.history = [result.historyEntry, ...state.history].slice(0, 200);
        renderSidebar();
      }
      setStatus(
        `${result.status} ${result.statusText || ''} • ${result.durationMs} ms • ${formatBytes(result.sizeBytes)}`.trim(),
      );
    } catch (err) {
      const errorPayload = err.payload || {
        error: err.message || 'Request failed',
        code: err.code || 'ERROR',
      };
      responseViewer?.setError(errorPayload);
      setStatus(`Error: ${errorPayload.error}`);
    } finally {
      state.sending = false;
      requestBar && (requestBar.loading = false);
    }
  }

  function loadRequest(collectionId, request) {
    state.activeCollectionId = collectionId || '';
    state.activeRequestId = request.id || '';
    state.request = {
      name: request.name || '',
      method: request.method || 'GET',
      url: request.url || '',
      params: cloneValue(request.params || []),
      headers: cloneValue(request.headers || []),
      bodyMode: request.bodyMode || 'none',
      body: request.body || '',
      ignoreUntrustedCerts: Boolean(request.ignoreUntrustedCerts),
    };
    syncEditorViews();
    renderSidebar();
    setStatus(`Loaded "${state.request.name || state.request.url}"`);
  }

  function loadHistoryEntry(entry) {
    const snap = entry.snapshot || {};
    state.activeCollectionId = '';
    state.activeRequestId = '';
    state.request = {
      name: '',
      method: snap.method || entry.method || 'GET',
      url: snap.url ?? entry.url ?? '',
      params: cloneValue(snap.params || parseQueryParams(entry.url || '')),
      headers: cloneValue(snap.headers || []),
      bodyMode: snap.bodyMode || 'none',
      body: snap.body || '',
      ignoreUntrustedCerts: Boolean(snap.ignoreUntrustedCerts),
    };

    if (
      snap.environment &&
      state.environments.some((env) => env.name === snap.environment)
    ) {
      state.activeEnvironment = snap.environment;
      persistActiveEnvironment(state.activeEnvironment);
      renderEnvBar();
    }

    syncEditorViews();
    renderSidebar();
    setStatus(`Loaded history item (${state.request.method} ${state.request.url})`);
  }

  function handleKeydown(e) {
    const mod = Boolean(e.ctrlKey || e.metaKey);

    if (mod && e.key === 'Enter') {
      e.preventDefault();
      sendActiveRequest();
      return;
    }

    if (mod && String(e.key).toLowerCase() === 's') {
      e.preventDefault();
      saveActiveRequest();
      return;
    }

    if (mod && String(e.key).toLowerCase() === 'k') {
      e.preventDefault();
      sidebar?.focusFilter?.();
      return;
    }

    if (e.key === '/' && !mod && !e.altKey && !isEditableTarget(e.target)) {
      e.preventDefault();
      sidebar?.focusFilter?.();
      return;
    }

    if (e.key === 'Escape') {
      if (state.saveModalOpen) {
        e.preventDefault();
        closeSaveModal();
        return;
      }
      if (envBar?.closeDrawer?.()) {
        e.preventDefault();
        return;
      }
      if (sidebar?.filter) {
        e.preventDefault();
        sidebar.clearFilter();
      }
    }
  }

  // --- Wire component events ---

  const onRequestBarChange = (e) => {
    const { method, url, ignoreUntrustedCerts } = e.detail;
    const prevUrl = state.request.url;
    state.request.method = method;
    state.request.url = url;
    state.request.ignoreUntrustedCerts = ignoreUntrustedCerts;

    if (url !== prevUrl && requestEditor) {
      const parsedEnabled = parseQueryParams(url);
      const disabledRows = state.request.params.filter((p) => p.enabled === false);
      state.request.params = [...parsedEnabled, ...disabledRows];
      requestEditor.params = state.request.params;
    }
  };

  const onRequestSend = () => {
    sendActiveRequest();
  };

  const onRequestEditorChange = (e) => {
    const { params, headers, bodyMode, body } = e.detail;
    const prevParamsSerialized = JSON.stringify(state.request.params);
    const nextParamsSerialized = JSON.stringify(params);

    state.request.params = cloneValue(params);
    state.request.headers = cloneValue(headers);
    state.request.bodyMode = bodyMode;
    state.request.body = body;

    if (prevParamsSerialized !== nextParamsSerialized && requestBar) {
      const mergedUrl = mergeQueryParams(state.request.url, state.request.params);
      if (mergedUrl !== state.request.url) {
        state.request.url = mergedUrl;
        requestBar.url = mergedUrl;
      }
    }
  };

  const onCollectionCreate = async (e) => {
    try {
      const { collection } = await api.createCollection(e.detail.name);
      upsertCollectionInState(collection);
      renderSidebar();
      setStatus(`Created collection "${collection.name}"`);
    } catch (err) {
      setStatus(`Create collection failed: ${err.message}`);
    }
  };

  const onCollectionDuplicate = async (e) => {
    try {
      const { collection } = await api.duplicateCollection(e.detail.collectionId);
      upsertCollectionInState(collection);
      renderSidebar();
      setStatus(`Duplicated collection "${collection.name}"`);
    } catch (err) {
      setStatus(`Duplicate failed: ${err.message}`);
    }
  };

  const onCollectionDelete = async (e) => {
    try {
      await api.deleteCollection(e.detail.collectionId);
      state.collections = state.collections.filter((c) => c.id !== e.detail.collectionId);
      if (state.activeCollectionId === e.detail.collectionId) {
        state.activeCollectionId = '';
        state.activeRequestId = '';
      }
      renderSidebar();
      setStatus('Deleted collection');
    } catch (err) {
      setStatus(`Delete failed: ${err.message}`);
    }
  };

  const onRequestSelect = (e) => {
    loadRequest(e.detail.collectionId, e.detail.request);
  };

  const onRequestDuplicate = async (e) => {
    try {
      const { collection, request } = await api.duplicateRequest(
        e.detail.collectionId,
        e.detail.requestId,
      );
      upsertCollectionInState(collection);
      renderSidebar();
      setStatus(`Duplicated "${request.name}"`);
    } catch (err) {
      setStatus(`Duplicate failed: ${err.message}`);
    }
  };

  const onRequestDelete = async (e) => {
    try {
      const { collection } = await api.deleteRequest(
        e.detail.collectionId,
        e.detail.requestId,
      );
      upsertCollectionInState(collection);
      if (state.activeRequestId === e.detail.requestId) {
        state.activeRequestId = '';
      }
      renderSidebar();
      setStatus('Deleted request');
    } catch (err) {
      setStatus(`Delete failed: ${err.message}`);
    }
  };

  const onHistorySelect = (e) => {
    loadHistoryEntry(e.detail.entry);
  };

  const onHistoryClear = async () => {
    try {
      await api.clearHistory();
      state.history = [];
      renderSidebar();
      setStatus('Cleared history');
    } catch (err) {
      setStatus(`Clear history failed: ${err.message}`);
    }
  };

  const onEnvSelect = (e) => {
    state.activeEnvironment = e.detail.name || '';
    persistActiveEnvironment(state.activeEnvironment);
    setStatus(
      state.activeEnvironment
        ? `Environment: ${state.activeEnvironment}`
        : 'Environment: none',
    );
  };

  const onEnvCreate = async (e) => {
    try {
      const { environment } = await api.saveEnvironment(e.detail.name, []);
      const idx = state.environments.findIndex((item) => item.name === environment.name);
      if (idx === -1) {
        state.environments = [...state.environments, environment].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      } else {
        state.environments[idx] = environment;
      }
      state.activeEnvironment = environment.name;
      persistActiveEnvironment(state.activeEnvironment);
      renderEnvBar();
      setStatus(`Created environment "${environment.name}"`);
    } catch (err) {
      setStatus(`Create environment failed: ${err.message}`);
    }
  };

  const onEnvSave = async (e) => {
    try {
      const { environment } = await api.saveEnvironment(e.detail.name, e.detail.variables);
      const idx = state.environments.findIndex((item) => item.name === environment.name);
      if (idx === -1) {
        state.environments = [...state.environments, environment];
      } else {
        const next = [...state.environments];
        next[idx] = environment;
        state.environments = next;
      }
      renderEnvBar();
      setStatus(`Saved environment "${environment.name}"`);
    } catch (err) {
      setStatus(`Save environment failed: ${err.message}`);
    }
  };

  const onEnvDelete = async (e) => {
    try {
      await api.deleteEnvironment(e.detail.name);
      state.environments = state.environments.filter((item) => item.name !== e.detail.name);
      if (state.activeEnvironment === e.detail.name) {
        state.activeEnvironment = '';
        persistActiveEnvironment('');
      }
      renderEnvBar();
      setStatus(`Deleted environment "${e.detail.name}"`);
    } catch (err) {
      setStatus(`Delete environment failed: ${err.message}`);
    }
  };

  const onSaveModalKeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmSaveModal();
    }
  };

  requestBar?.addEventListener('request-bar-change', onRequestBarChange);
  requestBar?.addEventListener('request-send', onRequestSend);
  requestEditor?.addEventListener('request-editor-change', onRequestEditorChange);

  sidebar?.addEventListener('collection-create', onCollectionCreate);
  sidebar?.addEventListener('collection-duplicate', onCollectionDuplicate);
  sidebar?.addEventListener('collection-delete', onCollectionDelete);
  sidebar?.addEventListener('request-select', onRequestSelect);
  sidebar?.addEventListener('request-duplicate', onRequestDuplicate);
  sidebar?.addEventListener('request-delete', onRequestDelete);
  sidebar?.addEventListener('request-save-trigger', saveActiveRequest);
  sidebar?.addEventListener('history-select', onHistorySelect);
  sidebar?.addEventListener('history-clear', onHistoryClear);

  envBar?.addEventListener('env-select', onEnvSelect);
  envBar?.addEventListener('env-create', onEnvCreate);
  envBar?.addEventListener('env-save', onEnvSave);
  envBar?.addEventListener('env-delete', onEnvDelete);

  saveCollectionSelect?.addEventListener('change', syncNewCollectionFieldVisibility);
  saveCancelBtn?.addEventListener('click', closeSaveModal);
  saveConfirmBtn?.addEventListener('click', confirmSaveModal);
  saveNameInput?.addEventListener('keydown', onSaveModalKeydown);
  saveNewColInput?.addEventListener('keydown', onSaveModalKeydown);

  root.addEventListener('keydown', handleKeydown);

  async function init() {
    try {
      const [colRes, envRes, histRes] = await Promise.all([
        api.getCollections(),
        api.getEnvironments(),
        api.getHistory(),
      ]);

      state.collections = colRes.collections || [];
      state.environments = envRes.environments || [];
      state.history = histRes.history || [];

      const savedEnv = readPersistedEnvironment();
      state.activeEnvironment = state.environments.some((e) => e.name === savedEnv)
        ? savedEnv
        : '';

      renderEnvBar();
      renderSidebar();
      syncEditorViews();
      setStatus('Ready — bound to 127.0.0.1');
    } catch (err) {
      setStatus(`Initialization error: ${err.message}`);
    }
  }

  function destroy() {
    root.removeEventListener('keydown', handleKeydown);
  }

  return {
    state,
    init,
    destroy,
    sendActiveRequest,
    saveActiveRequest,
    openSaveModal,
    closeSaveModal,
    confirmSaveModal,
    loadRequest,
    loadHistoryEntry,
  };
}

if (typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined') {
  const start = () => {
    const controller = createAppController({
      root: globalThis.document,
      storage: globalThis.localStorage,
    });
    controller.init();
  };

  if (globalThis.document.readyState === 'loading') {
    globalThis.document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
