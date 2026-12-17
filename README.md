# APEyez

A lightweight, zero-dependency, Insomnia-style local HTTP client powered by a Node.js server bound strictly to `127.0.0.1` and a Light DOM Web Components frontend in a high-contrast retro terminal dark theme.

## Features

- **Zero Runtime Dependencies:** Built exclusively on Node.js standard modules (`node:http`, `node:https`, `node:fs/promises`, `node:crypto`, `node:test`) and native browser APIs (`HTMLElement`, `CustomEvent`, `fetch`).
- **Request Builder:**
  - Methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`
  - URL bar with `{{variable}}` interpolation and two-way Query Params syncing
  - Explicit **Ignore Untrusted SSL** toggle (`rejectUnauthorized: false` when enabled; strict certificate validation by default)
  - Explicit `Cookie` header support with no hidden cookie jar
- **Key-Value & Raw Modes:** Add, remove, and toggle individual rows, or switch to Raw `Key: Value` editing (disabled rows round-trip with a `# ` prefix).
- **Body Editor:** Supports `None`, `JSON` (with inline validation and Prettify formatting), `Text`, and `Form URL-Encoded`.
- **Response Viewer:** Status badge color-coding (`2xx`/`3xx`/`4xx`/`5xx`), duration (`ms`), formatted byte size, Pretty/Raw body toggle, Copy Body action, and response headers table.
- **Collections, Environments & History:** Persisted locally as readable JSON files under `data/`.

## Getting Started

Requires **Node.js 18+** (with ES Modules and `node:test` support).

Start the local server:

```bash
npm start
```

By default, APEyez listens at `http://127.0.0.1:3000`. You can customize the port with the `PORT` environment variable:

```bash
PORT=4200 npm start
```

Run the test suite:

```bash
npm test
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + Enter` | Send active request |
| `Ctrl/Cmd + S` | Save active request (or open Save dialog) |
| `Ctrl/Cmd + K` or `/` | Focus collection & history filter (`/` when outside text inputs) |
| `ArrowLeft` / `ArrowRight` / `Home` / `End` | Navigate request and response tabs |
| `Escape` | Dismiss Save dialog, environment drawer, or active filter |

## Local Server API

All endpoints are served alongside static assets on `127.0.0.1`:

- `POST /api/request/send` — Interpolate active environment variables, execute outbound HTTP/HTTPS request, record history, and return status, headers, body, timing, and byte size.
- `GET /api/collections` & `POST /api/collections` — List or create collections.
- `GET / PUT / DELETE /api/collections/:id` — Read, update, or delete a collection.
- `POST /api/collections/:id/duplicate` — Duplicate a collection and its requests.
- `POST /api/collections/:id/requests` — Add a request to a collection.
- `PUT / DELETE /api/collections/:id/requests/:reqId` — Update or delete a saved request.
- `POST /api/collections/:id/requests/:reqId/duplicate` — Duplicate a saved request.
- `GET /api/environments` & `GET / PUT / DELETE /api/environments/:name` — Manage named environment variable profiles.
- `GET /api/history` & `DELETE /api/history` — Read or clear request execution history.

## Project Structure

```text
APEyez/
├── package.json
├── server/
│   ├── index.js              # Loopback HTTP server (127.0.0.1)
│   ├── routes.js             # API router and static file server
│   ├── http-runner.js        # Outbound HTTP/HTTPS client & SSL toggle
│   ├── storage.js            # Atomic JSON disk persistence
│   └── interpolation.js      # Re-export of shared interpolation helpers
├── public/
│   ├── index.html
│   ├── app.js                # State store, API client, keyboard shortcuts
│   ├── styles/
│   │   └── terminal.css      # Retro terminal dark theme & split-pane layout
│   ├── lib/
│   │   ├── dom.js            # Light DOM element & tab keyboard helpers
│   │   └── interpolation.js  # {{var}} interpolation, query sync, KV/Raw, bytes
│   └── components/
│       ├── kv-editor.js
│       ├── request-bar.js
│       ├── request-editor.js
│       ├── response-viewer.js
│       ├── collection-sidebar.js
│       └── env-bar.js
├── data/                     # Local JSON storage (collections, environments, history)
└── test/
    ├── interpolation.test.js
    ├── http-runner.test.js
    ├── storage.test.js
    ├── server.test.js
    ├── components.test.js
    └── app.test.js
```
