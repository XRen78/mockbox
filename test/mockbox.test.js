import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMockServer, compilePath, interpolate } from "../src/index.js";

test("compilePath and interpolate handle params, query, and body", () => {
  const compiled = compilePath("/api/users/:id/posts/:postId");
  const match = compiled.regex.exec("/api/users/42/posts/99");
  assert.ok(match);
  assert.deepEqual(compiled.paramNames, ["id", "postId"]);
  assert.equal(match[1], "42");
  assert.equal(match[2], "99");

  const rendered = interpolate(
    { greeting: "Hello {{body.name}}", id: "{{params.id}}", nested: ["{{query.lang}}"] },
    { params: { id: "42" }, query: { lang: "fr" }, body: { name: "Ada" } }
  );
  assert.deepEqual(rendered, { greeting: "Hello Ada", id: "42", nested: ["fr"] });
});

test("mock server serves dynamic routes, chaos errors, and inspector endpoints", async () => {
  const server = createMockServer({
    routes: [
      {
        method: "GET",
        path: "/api/users/:id",
        status: 200,
        body: { id: "{{params.id}}", role: "{{query.role}}" },
      },
      {
        method: "POST",
        path: "/api/items",
        status: 201,
        body: { created: true, title: "{{body.title}}" },
      },
      {
        method: "GET",
        path: "/api/always-fail",
        errorRate: 1.0,
        errorStatus: 503,
        body: { ok: true },
      },
    ],
  });

  const { url } = await server.start(0);
  try {
    // 1. Dynamic GET with params & query
    const res1 = await fetch(`${url}/api/users/77?role=admin`);
    assert.equal(res1.status, 200);
    assert.deepEqual(await res1.json(), { id: "77", role: "admin" });

    // 2. POST with JSON body interpolation
    const res2 = await fetch(`${url}/api/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Widget" }),
    });
    assert.equal(res2.status, 201);
    assert.deepEqual(await res2.json(), { created: true, title: "Widget" });

    // 3. Chaos failure injection
    const res3 = await fetch(`${url}/api/always-fail`);
    assert.equal(res3.status, 503);

    // 4. Health & Inspector endpoints
    const health = await (await fetch(`${url}/__mockbox/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.routes, 3);
    assert.equal(health.recordedRequests, 3);

    const reqLog = await (await fetch(`${url}/__mockbox/requests`)).json();
    assert.equal(reqLog.count, 3);
    assert.equal(reqLog.requests[1].body.title, "Widget");

    // 5. Clear inspector log
    await fetch(`${url}/__mockbox/requests`, { method: "DELETE" });
    assert.equal(server.requests.length, 0);
  } finally {
    await server.stop();
  }
});

test("record and replay modes capture upstream responses and replay offline", async () => {
  const fixturesDir = fs.mkdtempSync(path.join(os.tmpdir(), "mockbox-fixtures-"));

  // Upstream server that counts hits
  let upstreamHits = 0;
  const upstream = createMockServer({
    routes: [
      {
        method: "GET",
        path: "/v1/status",
        handler: () => {
          upstreamHits++;
          return {
            status: 200,
            headers: { "X-Upstream": "live" },
            body: { version: "1.2.3", hits: upstreamHits },
          };
        },
      },
    ],
  });

  const upInfo = await upstream.start(0);
  const recorder = createMockServer({
    mode: "record",
    target: upInfo.url,
    fixturesDir,
  });
  const recInfo = await recorder.start(0);

  try {
    const liveRes = await fetch(`${recInfo.url}/v1/status?env=prod`);
    assert.equal(liveRes.status, 200);
    assert.equal(liveRes.headers.get("x-upstream"), "live");
    assert.deepEqual(await liveRes.json(), { version: "1.2.3", hits: 1 });
    assert.equal(upstreamHits, 1);
  } finally {
    await recorder.stop();
    await upstream.stop();
  }

  // Upstream is now stopped! Start replay server and verify offline replay works.
  const replayer = createMockServer({
    mode: "replay",
    fixturesDir,
  });
  const repInfo = await replayer.start(0);

  try {
    const replayRes = await fetch(`${repInfo.url}/v1/status?env=prod`);
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.headers.get("x-upstream"), "live");
    assert.deepEqual(await replayRes.json(), { version: "1.2.3", hits: 1 });

    const missRes = await fetch(`${repInfo.url}/v1/unknown`);
    assert.equal(missRes.status, 404);
  } finally {
    await replayer.stop();
    fs.rmSync(fixturesDir, { recursive: true, force: true });
  }
});

test("supports matchHeaders and sequential stateful responses", async () => {
  const server = createMockServer({
    routes: [
      {
        method: "GET",
        path: "/api/retry",
        matchHeaders: { "x-api-key": "secret123" },
        responses: [
          { status: 503, body: { attempt: 1, ok: false } },
          { status: 200, body: { attempt: 2, ok: true } },
        ],
      },
    ],
  });
  const { url } = await server.start(0);
  try {
    const unauth = await fetch(`${url}/api/retry`);
    assert.equal(unauth.status, 404);

    const first = await fetch(`${url}/api/retry`, { headers: { "x-api-key": "secret123" } });
    assert.equal(first.status, 503);
    assert.deepEqual(await first.json(), { attempt: 1, ok: false });

    const second = await fetch(`${url}/api/retry`, { headers: { "x-api-key": "secret123" } });
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { attempt: 2, ok: true });
  } finally {
    await server.stop();
  }
});
