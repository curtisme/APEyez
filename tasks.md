## 5. Actionable Task Breakdown

### Phase 1: Project Skeleton & Pure Logic Unit Tests

* \[ \] **Task 1.1:** Initialize `package.json` with `"type": "module"` and `"test": "node --test"` script; create base folder structure (`server/`, `public/`, `test/`, `data/`).
* \[ \] **Task 1.2:** Implement pure helper functions in `server/interpolation.js` (`interpolateString`, `mergeQueryParams`, `parseRawKeyValue`, `serializeKeyValueToRaw`, `formatBytes`).
* \[ \] **Task 1.3:** Write unit tests in `test/interpolation.test.js` covering missing variables, nested/multiple `{{vars}}`, query param syncing, raw-to-KV parsing/round-tripping, and byte formatting.

### Phase 2: Outbound HTTP Runner & SSL Toggle Tests

* \[ \] **Task 2.1:** Implement `server/http-runner.js` using Node's `node:http` / `node:https` so requests support all methods, explicit `Cookie` headers, request bodies, timeouts, and an `ignoreUntrustedCerts` boolean (`rejectUnauthorized: !ignoreUntrustedCerts`).
* \[ \] **Task 2.2:** Write unit/integration tests in `test/http-runner.test.js` using ephemeral local test servers (including an HTTPS server with a self-signed cert) to verify `ignoreUntrustedCerts: false` rejects and `ignoreUntrustedCerts: true` succeeds, plus headers, `Cookie` passthrough, body echo, timing, and size metrics.

### Phase 3: Disk Persistence & Local Server

* \[ \] **Task 3.1:** Implement `server/storage.js` for reading/writing collections, environments, and history to disk safely with atomic/clean file writes.
* \[ \] **Task 3.2:** Write unit tests in `test/storage.test.js` using temporary directories (`fs.mkdtemp`) to verify CRUD operations on collections, environments, and history without side effects.
* \[ \] **Task 3.3:** Implement `server/routes.js` and `server/index.js` binding strictly to `127.0.0.1` with static asset serving for `public/`.

### Phase 4: Retro Terminal Theme & Light DOM Web Components

* \[ \] **Task 4.1:** Create `public/styles/terminal.css` featuring the single high-contrast retro terminal dark theme, monospace typography, sharp borders, status color tokens, and split-pane layout.
* \[ \] **Task 4.2:** Build `<kv-editor>` (`public/components/kv-editor.js`) in Light DOM with row add/remove/enable toggles, explicit `Cookie` header support, and a **Key-Value / Raw** mode toggle that emits change events.
* \[ \] **Task 4.3:** Build `<request-bar>` (`public/components/request-bar.js`) with method select, URL input, **Ignore Untrusted SSL** toggle, and **Send** trigger.
* \[ \] **Task 4.4:** Build `<request-editor>` (`public/components/request-editor.js`) with tabbed **Params**, **Headers**, and **Body** (`None` / `JSON` / `Text` / `Form URL-Encoded` + JSON prettify).
* \[ \] **Task 4.5:** Build `<response-viewer>` (`public/components/response-viewer.js`) displaying status badge, duration, size, and **Body** (pretty/raw + copy) and **Headers** tabs.
* \[ \] **Task 4.6:** Build `<collection-sidebar>` and `<env-bar>` (`public/components/collection-sidebar.js`, `public/components/env-bar.js`) for saved requests, history items, and active environment selection.
* \[ \] **Task 4.7:** Write Light DOM Web Component tests in `test/components.test.js` verifying rendering, KV/raw mode switching, custom event emission, and state updates.

### Phase 5: App Wiring, Keyboard Shortcuts & Polish

* \[ \] **Task 5.1:** Wire components together in `public/app.js` and `public/index.html` with centralized state, `POST /api/request/send` execution, saving/loading requests, and history updates.
* \[ \] **Task 5.2:** Add global keyboard shortcuts (`Ctrl/Cmd + Enter` to send, `Ctrl/Cmd + S` to save, `/` or `Ctrl/Cmd + K` to filter, `Escape` to dismiss) and verify tab/focus order across all interactive controls.
* \[ \] **Task 5.3:** Run the full `npm test` suite and do an end-to-end smoke test against a local test endpoint (`GET`, `POST` JSON, custom `Cookie` header, self-signed HTTPS toggle, saved collection reload, and history reload).