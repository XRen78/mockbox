#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createMockServer } from "../src/index.js";

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
  printHelp();
  process.exit(0);
}

if (cmd === "-V" || cmd === "--version") {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  console.log(`mockbox ${pkg.version}`);
  process.exit(0);
}

function parseFlags(list) {
  const flags = {};
  for (let i = 0; i < list.length; i++) {
    const token = list[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = list[i + 1];
      if (!next || next.startsWith("-")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else if (token.startsWith("-")) {
      const key = token.slice(1);
      const next = list[i + 1];
      if (!next || next.startsWith("-")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return flags;
}

async function main() {
  const flags = parseFlags(args.slice(1));
  const port = Number(flags.port || flags.p || 4000);
  const host = String(flags.host || "127.0.0.1");
  const cors = !flags["no-cors"];

  if (cmd === "serve") {
    const configPath = path.resolve(String(flags.config || flags.c || "mockbox.json"));
    if (!fs.existsSync(configPath)) {
      console.error(`Config file not found: ${configPath}`);
      process.exit(2);
    }
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const server = createMockServer({
      mode: "mock",
      cors,
      routes: config.routes || [],
      onLog: (line) => console.log(`[mockbox] ${line}`),
    });
    const info = await server.start(port, host);
    console.log(`mockbox serving ${config.routes?.length || 0} route(s) at ${info.url}`);
    console.log(`Inspector: ${info.url}/__mockbox/requests`);
    return;
  }

  if (cmd === "record") {
    const target = flags.target || flags.t;
    const outDir = path.resolve(String(flags.out || flags.o || "./fixtures"));
    if (!target) {
      console.error("Usage: mockbox record --target <URL> [--out ./fixtures] [--port 4000]");
      process.exit(2);
    }
    const server = createMockServer({
      mode: "record",
      cors,
      target: String(target),
      fixturesDir: outDir,
      onLog: (line) => console.log(`[record] ${line}`),
    });
    const info = await server.start(port, host);
    console.log(`mockbox recording ${target} -> ${outDir} at ${info.url}`);
    return;
  }

  if (cmd === "replay") {
    const fixturesDir = path.resolve(String(flags.fixtures || flags.f || "./fixtures"));
    const server = createMockServer({
      mode: "replay",
      cors,
      fixturesDir,
      onLog: (line) => console.log(`[replay] ${line}`),
    });
    const info = await server.start(port, host);
    console.log(`mockbox replaying fixtures from ${fixturesDir} at ${info.url}`);
    return;
  }

  console.error(`Unknown command '${cmd}'. Run 'mockbox --help' for usage.`);
  process.exit(2);
}

function printHelp() {
  console.log(`mockbox — Zero-dependency HTTP mock server & record-replay proxy.

USAGE:
  mockbox <COMMAND> [OPTIONS]

COMMANDS:
  serve    Start a declarative mock server from a JSON config
    -c, --config <FILE>     Route config file (default: mockbox.json)
    -p, --port <PORT>       Port to listen on (default: 4000)
    --host <HOST>           Host to bind (default: 127.0.0.1)
    --no-cors               Disable automatic CORS headers

  record   Proxy requests to an upstream API and save deterministic fixtures
    -t, --target <URL>      Upstream base URL (e.g. https://api.example.com)
    -o, --out <DIR>         Output directory for fixtures (default: ./fixtures)
    -p, --port <PORT>       Port to listen on (default: 4000)

  replay   Serve previously recorded fixtures offline
    -f, --fixtures <DIR>    Fixtures directory (default: ./fixtures)
    -p, --port <PORT>       Port to listen on (default: 4000)

INSPECTOR ENDPOINTS:
  GET    /__mockbox/health     Server status & route count
  GET    /__mockbox/requests   List all received requests
  DELETE /__mockbox/requests   Clear recorded request log`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
