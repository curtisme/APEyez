# Local HTTP Client Specification & Task Breakdown

## 1. Overview & Goals

A lightweight, low-dependency, Insomnia-style HTTP client powered by a **local Node.js server** and a **Light DOM Web Components** frontend styled in a **minimalist, high-contrast retro terminal dark theme**. The project name is APEyez.

### Core Principles

* **Low dependencies:** Favor Node.js built-ins (`node:http`, `node:https`, `node:fs/promises`, `node:path`, `node:test`, `node:assert/strict`) and standard browser APIs (`HTMLElement`, `<template>`, `fetch`, `CustomEvent`). Avoid heavy UI frameworks or bloated build toolchains.
* **Light DOM + Plain CSS:** All Web Components render in the Light DOM so global stylesheets, keyboard navigation, and DOM inspection remain straightforward and predictable.
* **Test-driven momentum:** Maintain unit tests alongside pure logic, Node server/HTTP modules, and Light DOM Web Components throughout development.
* **Local-first & transparent:** Bind strictly to `127.0.0.1` (`localhost`) and persist collections, environments, and history as readable files on disk.

---

## 2. Visual & UX Specification

* **Theme:** Single dark theme only (no light/dark toggle). High-contrast minimalist retro terminal aesthetic:
  * Deep pitch/charcoal background (`#0a0c0e` / `#101418`), subtle hairline borders (`#242c34`), crisp bright foreground text (`#e6edf3`), muted metadata (`#7d8590`), and sharp terminal accents (e.g., phosphor green/amber/cyan status indicators).
  * Monospace-first typography (`ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`, `monospace`) with tight spacing, rectangular/sharp edges, and zero decorative fluff.
* **Keyboard-Driven Ergonomics:**
  * `Ctrl/Cmd + Enter`: Send active HTTP request.
  * `Ctrl/Cmd + S`: Save active request to collection.
  * `Ctrl/Cmd + K` (or `/`): Quick command/search filter across collections and history.
  * `Tab` / `Shift + Tab` and arrow/shortcut navigation across request/response tabs and key-value rows without mouse dependency.
  * `Escape`: Close modals/drawers or clear active filter/search.

---

## 3. Functional Specification

### 3.1 Request Builder & Editor

* **Request Bar:**
  * HTTP method selector (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`).
  * URL input supporting `{{variable}}` placeholders.
  * Explicit **Ignore Untrusted SSL Certs** toggle (`rejectUnauthorized: false` on HTTPS requests when enabled; `true` by default).
  * **Send** button and status/spinner indicator.
* **Key-Value + Raw Editing Mode:**
  * Default **Key-Value editor** for **Query Params** and **Headers** (and form/env entries), supporting:
    * Add row, delete row, enable/disable toggle per row.
    * Query params synced cleanly with the URL query string.
    * Explicit `Cookie` header support in headers (no automatic hidden cookie jar; cookies are only sent when explicitly configured in headers).
  * Toggleable **Raw mode** per applicable section (e.g., raw query string or raw `Key: Value` lines) with two-way parsing/serialization back to structured rows so power users can paste/edit quickly.
* **Body Editor:**
  * Mode selector: `None`, `JSON`, `Text`, `Form URL-Encoded`.
  * Prettify/format action for JSON bodies and clear validation feedback on malformed JSON when formatting/sending.

### 3.2 Response Viewer

* **Summary Strip:** HTTP status code & status text (high-contrast color coding for 2xx/3xx/4xx/5xx), response duration (`ms`), and body size (`bytes` / `KB`).
* **Response Tabs:**
  * **Body:** Formatted/pretty view (for JSON) and raw text view, plus a quick **Copy Body** action.
  * **Headers:** Key-value list of response headers.

### 3.3 Persistence, Environments & History

* **Collections & Saved Requests:** Stored as structured JSON/YAML files on disk under a workspace data directory, grouped by collection/folder, with create, load, update, duplicate, and delete operations.
* **Environments & Variables:** Named environments (e.g., `local`, `staging`) with key-value variables interpolated via `{{VAR_NAME}}` in URLs, headers, and bodies when executing requests.
* **Request History:** Chronological log of recent request executions (timestamp, method, URL, status, duration, snapshot) stored on disk so users can reload prior runs.

### 3.4 Local Node.js Server API

* Serves the static frontend (`index.html`, plain CSS, ES module Web Components) and exposes JSON endpoints on `127.0.0.1`:
  * `POST /api/request/send`: Resolves environment variables, executes the outbound HTTP/HTTPS request via Node (honoring the untrusted SSL toggle, method, headers including explicit `Cookie`, and body), records history, and returns status, headers, body, timing, and size.
  * `GET /api/collections` & `POST / PUT / DELETE /api/collections/...`: Manage collections and saved requests on disk.
  * `GET /api/environments` & `PUT /api/environments/:name`: Manage environment profiles and variables.
  * `GET /api/history`: Read recent request history.

---

## 4. Suggested Project Structure

```text
http-client/
├── package.json
├── server/
│   ├── index.js              # Local HTTP server bound to 127.0.0.1
│   ├── http-runner.js        # Outbound HTTP/HTTPS execution + SSL toggle
│   ├── interpolation.js      # Pure {{variable}} & URL/header/body helpers
│   ├── storage.js            # Disk persistence for collections, envs, history
│   └── routes.js             # API route handlers
├── public/
│   ├── index.html
│   ├── styles/
│   │   └── terminal.css      # Retro high-contrast dark theme & layout
│   ├── app.js                # Client state store, keyboard shortcuts, API client
│   └── components/
│       ├── request-bar.js
│       ├── kv-editor.js
│       ├── request-editor.js
│       ├── response-viewer.js
│       ├── collection-sidebar.js
│       └── env-bar.js
├── data/                     # Git-ignored or local workspace data (collections, envs, history)
└── test/
    ├── interpolation.test.js
    ├── http-runner.test.js
    ├── storage.test.js
    └── components.test.js
```