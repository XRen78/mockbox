# mockbox

[![Release](https://img.shields.io/github/v/release/XRen78/mockbox?style=flat-square&color=58a6ff)](https://github.com/XRen78/mockbox/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B%20zero--deps-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)

**Zero-dependency HTTP mock server, record-and-replay proxy, and programmatic test double for Node.js (18+).**

```text
$ mockbox serve --config examples/mockbox.json --port 4000
mockbox serving 3 route(s) at http://127.0.0.1:4000
Inspector: http://127.0.0.1:4000/__mockbox/requests
[mockbox] GET /api/users/42?role=admin -> 200 (26ms)
[mockbox] POST /api/orders -> 201 (2ms)
[mockbox] GET /api/flaky -> 503 [chaos] (1ms)
```

## Features

- **Zero npm dependencies** — built purely on Node.js built-ins (`node:http`, `node:https`, `node:fs`, `node:crypto`).
- **Declarative JSON mock server** — dynamic path parameters (`/api/users/:id`), query matching, response templating (`{{params.id}}`, `{{query.role}}`, `{{body.item}}`), latency simulation (`delayMs`), and chaos error injection (`errorRate`).
- **Record & Replay proxy** — proxy live APIs to save deterministic fixture files on disk, then replay them offline in tests and CI.
- **Built-in Request Inspector** — `GET /__mockbox/requests`, `DELETE /__mockbox/requests`, and `GET /__mockbox/health`.
- **Programmatic API** — drop straight into `node:test`, Vitest, or Jest with ephemeral ports (`server.start(0)`).

## Quickstart

```bash
# Install directly from GitHub
npm install -g github:XRen78/mockbox

# 1. Start a declarative mock server
mockbox serve --config examples/mockbox.json --port 4000

# 2. Record live upstream responses into ./fixtures
mockbox record --target https://jsonplaceholder.typicode.com --out ./fixtures --port 4000

# 3. Replay recorded fixtures completely offline
mockbox replay --fixtures ./fixtures --port 4000
```

## Programmatic Usage

```js
import { createMockServer } from "mockbox";

const server = createMockServer({
  routes: [
    {
      method: "GET",
      path: "/api/users/:id",
      status: 200,
      body: { id: "{{params.id}}", role: "{{query.role}}" },
    },
  ],
});

const { url } = await server.start(0);
const res = await fetch(`${url}/api/users/42?role=admin`);
console.log(await res.json()); // { id: "42", role: "admin" }
await server.stop();
```

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

MIT — see [LICENSE](./LICENSE).
