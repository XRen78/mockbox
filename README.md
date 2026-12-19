# mockbox

**Zero-dependency HTTP mock server, record-and-replay proxy, and programmatic test double for Node.js (18+).**

## Features

- **Zero npm dependencies** — built purely on Node.js standard modules (`node:http`, `node:https`, `node:fs`, `node:crypto`).
- **Declarative JSON mock server** — dynamic path parameters (`/api/users/:id`), query matching, response templating (`{{params.id}}`, `{{query.role}}`, `{{body.item}}`), latency simulation (`delayMs`), and chaos error injection (`errorRate`).
- **Record & Replay proxy** — proxy real APIs to save deterministic fixture files on disk, then replay them offline in tests and CI.
- **Built-in Request Inspector** — `GET /__mockbox/requests`, `DELETE /__mockbox/requests`, and `GET /__mockbox/health` for asserting outgoing HTTP calls.
- **Programmatic API** — drop straight into `node:test`, Vitest, or Jest with ephemeral ports (`server.start(0)`).

## Quickstart (CLI)

```bash
# 1. Start a declarative mock server
node bin/mockbox.js serve --config examples/mockbox.json --port 4000

# 2. Record live upstream responses into ./fixtures
node bin/mockbox.js record --target https://jsonplaceholder.typicode.com --out ./fixtures --port 4000

# 3. Replay recorded fixtures completely offline
node bin/mockbox.js replay --fixtures ./fixtures --port 4000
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

const { url } = await server.start(0); // random free port
const res = await fetch(`${url}/api/users/42?role=admin`);
console.log(await res.json()); // { id: "42", role: "admin" }
console.log(server.requests.length); // 1
await server.stop();
```

## Running Tests

```bash
npm test
```

## License

MIT — see [LICENSE](./LICENSE).
