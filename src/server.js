import http from "node:http";
import https from "node:https";
import { matchRoute, interpolate } from "./matcher.js";
import { loadFixture, saveFixture } from "./fixtures.js";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveDelay(delayMs) {
  if (typeof delayMs === "number" && delayMs > 0) return delayMs;
  if (Array.isArray(delayMs) && delayMs.length === 2) {
    const [min, max] = delayMs;
    return Math.floor(min + Math.random() * Math.max(0, max - min));
  }
  return 0;
}

function applyCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD");
  res.setHeader("Access-Control-Allow-Headers", "*");
}

function proxyRequest(targetBase, method, pathWithSearch, reqHeaders, bodyBuf) {
  return new Promise((resolve, reject) => {
    const targetUrl = new URL(pathWithSearch, targetBase);
    const client = targetUrl.protocol === "https:" ? https : http;

    const headers = {};
    for (const [k, v] of Object.entries(reqHeaders)) {
      if (!HOP_BY_HOP_HEADERS.has(k.toLowerCase())) {
        headers[k] = v;
      }
    }
    headers["host"] = targetUrl.host;
    if (bodyBuf.length > 0) {
      headers["content-length"] = String(bodyBuf.length);
    }

    const upstream = client.request(
      targetUrl,
      { method, headers },
      (upRes) => {
        const chunks = [];
        upRes.on("data", (c) => chunks.push(c));
        upRes.on("end", () => {
          const respHeaders = {};
          for (const [k, v] of Object.entries(upRes.headers)) {
            if (!HOP_BY_HOP_HEADERS.has(k.toLowerCase())) {
              respHeaders[k] = v;
            }
          }
          resolve({
            status: upRes.statusCode || 200,
            headers: respHeaders,
            body: Buffer.concat(chunks),
          });
        });
      }
    );

    upstream.on("error", reject);
    if (bodyBuf.length > 0) upstream.write(bodyBuf);
    upstream.end();
  });
}

/**
 * Create a MockBox HTTP server.
 *
 * Modes:
 * - "mock"   (default): serves declarative routes
 * - "record": proxies requests to `target`, saves fixtures to `fixturesDir`
 * - "replay": replays previously recorded fixtures from `fixturesDir`
 */
export function createMockServer(options = {}) {
  const mode = options.mode || "mock";
  const cors = options.cors !== false;
  const routes = Array.isArray(options.routes) ? [...options.routes] : [];
  const target = options.target || null;
  const fixturesDir = options.fixturesDir || "./fixtures";
  const onLog = typeof options.onLog === "function" ? options.onLog : null;

  const recordedRequests = [];

  const server = http.createServer(async (req, res) => {
    const startedAt = Date.now();
    if (cors) applyCors(res);

    if (req.method === "OPTIONS" && cors) {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || "/", "http://localhost");
    const pathname = urlObj.pathname;
    const search = urlObj.search;
    const query = Object.fromEntries(urlObj.searchParams.entries());
    const method = (req.method || "GET").toUpperCase();

    // Built-in admin/inspector endpoints
    if (pathname === "/__mockbox/health" && method === "GET") {
      const payload = JSON.stringify({
        ok: true,
        mode,
        routes: routes.length,
        recordedRequests: recordedRequests.length,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(payload);
      return;
    }

    if (pathname === "/__mockbox/requests") {
      if (method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ count: recordedRequests.length, requests: recordedRequests }, null, 2));
        return;
      }
      if (method === "DELETE") {
        recordedRequests.length = 0;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ cleared: true }));
        return;
      }
    }

    const rawBody = await readBody(req);
    const bodyText = rawBody.toString("utf8");
    let parsedBody = null;
    if (bodyText.length > 0) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = bodyText;
      }
    }

    const entry = {
      timestamp: new Date().toISOString(),
      method,
      path: pathname,
      query,
      headers: req.headers,
      body: parsedBody,
      matched: false,
      status: 404,
    };
    recordedRequests.push(entry);

    try {
      if (mode === "record") {
        if (!target) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Record mode requires a 'target' URL" }));
          return;
        }
        const upstream = await proxyRequest(target, method, pathname + search, req.headers, rawBody);
        const contentType = String(upstream.headers["content-type"] || "");
        const isText =
          contentType.includes("json") ||
          contentType.startsWith("text/") ||
          contentType.includes("xml") ||
          contentType.includes("javascript");

        const fixture = {
          request: { method, path: pathname, query },
          response: {
            status: upstream.status,
            headers: upstream.headers,
            encoding: isText ? "utf8" : "base64",
            body: isText ? upstream.body.toString("utf8") : upstream.body.toString("base64"),
          },
          recordedAt: new Date().toISOString(),
        };
        saveFixture(fixturesDir, method, pathname, search, fixture);
        entry.matched = true;
        entry.status = upstream.status;

        res.writeHead(upstream.status, upstream.headers);
        res.end(upstream.body);
        if (onLog) onLog(`${method} ${pathname}${search} -> ${upstream.status} [recorded] (${Date.now() - startedAt}ms)`);
        return;
      }

      if (mode === "replay") {
        const fixture = loadFixture(fixturesDir, method, pathname, search);
        if (!fixture) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "No recorded fixture found", method, path: pathname, query }));
          if (onLog) onLog(`${method} ${pathname}${search} -> 404 [miss]`);
          return;
        }
        const status = fixture.response.status || 200;
        const headers = fixture.response.headers || {};
        const buf =
          fixture.response.encoding === "base64"
            ? Buffer.from(fixture.response.body || "", "base64")
            : Buffer.from(fixture.response.body || "", "utf8");

        entry.matched = true;
        entry.status = status;
        res.writeHead(status, headers);
        res.end(buf);
        if (onLog) onLog(`${method} ${pathname}${search} -> ${status} [replayed] (${Date.now() - startedAt}ms)`);
        return;
      }

      // Default "mock" mode
      for (const route of routes) {
        const matched = matchRoute(route, method, pathname, query, req.headers);
        if (!matched) continue;

        entry.matched = true;

        // Support sequential stateful responses: responses: [{ status, body, headers }, ...]
        const activeRoute =
          Array.isArray(route.responses) && route.responses.length > 0
            ? {
                ...route,
                ...route.responses[(route._seqIdx = (route._seqIdx ?? -1) + 1) % route.responses.length],
              }
            : route;

        const delay = resolveDelay(activeRoute.delayMs);
        if (delay > 0) await sleep(delay);

        // Optional chaos error injection
        if (
          typeof activeRoute.errorRate === "number" &&
          activeRoute.errorRate > 0 &&
          Math.random() < activeRoute.errorRate
        ) {
          const errStatus = activeRoute.errorStatus || 503;
          entry.status = errStatus;
          res.writeHead(errStatus, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Injected chaos failure", status: errStatus }));
          if (onLog) onLog(`${method} ${pathname}${search} -> ${errStatus} [chaos] (${Date.now() - startedAt}ms)`);
          return;
        }

        const ctx = {
          params: matched.params,
          query,
          body: parsedBody && typeof parsedBody === "object" ? parsedBody : {},
          headers: req.headers,
        };

        if (typeof activeRoute.handler === "function") {
          const result = await activeRoute.handler(ctx, req, res);
          if (!res.writableEnded && result !== undefined) {
            const status = result.status || 200;
            entry.status = status;
            const headers = { "Content-Type": "application/json", ...(result.headers || {}) };
            const payload =
              typeof result.body === "string" ? result.body : JSON.stringify(result.body ?? {});
            res.writeHead(status, headers);
            res.end(payload);
          }
          return;
        }

        const status = activeRoute.status || 200;
        entry.status = status;
        const headers = { ...(activeRoute.headers || {}) };
        const renderedBody = interpolate(activeRoute.body ?? {}, ctx);

        let payload;
        if (typeof renderedBody === "string") {
          if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
            headers["Content-Type"] = "text/plain; charset=utf-8";
          }
          payload = renderedBody;
        } else {
          if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
            headers["Content-Type"] = "application/json; charset=utf-8";
          }
          payload = JSON.stringify(renderedBody);
        }

        res.writeHead(status, headers);
        res.end(payload);
        if (onLog) onLog(`${method} ${pathname}${search} -> ${status} (${Date.now() - startedAt}ms)`);
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "No matching mock route", method, path: pathname }));
      if (onLog) onLog(`${method} ${pathname}${search} -> 404`);
    } catch (err) {
      entry.status = 502;
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "MockBox error", message: err.message }));
    }
  });

  let boundPort = null;
  let boundHost = "127.0.0.1";

  return {
    get url() {
      if (boundPort === null) return null;
      return `http://${boundHost}:${boundPort}`;
    },
    get port() {
      return boundPort;
    },
    get requests() {
      return recordedRequests;
    },
    resetRequests() {
      recordedRequests.length = 0;
    },
    addRoute(route) {
      routes.push(route);
    },
    start(port = 4000, host = "127.0.0.1") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.removeListener("error", reject);
          const addr = server.address();
          boundPort = addr.port;
          boundHost = host;
          resolve({ port: boundPort, host: boundHost, url: `http://${boundHost}:${boundPort}` });
        });
      });
    },
    stop() {
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
