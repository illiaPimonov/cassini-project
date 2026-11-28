import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../src/run.js";

/** Minimal fake of the CASSINI API that keeps state like the real one. */
function fakeApi() {
  const sessions = new Map();
  const readings = new Map();
  const calls = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push(`${init.method ?? "GET"} ${pathname}`);
    if (pathname === "/health/ready") return json(200, {});
    if (pathname === "/sessions" && init.method === "POST") {
      const existing = sessions.get(body.id);
      sessions.set(body.id, body);
      return json(existing ? 200 : 201, body);
    }
    const m = pathname.match(/^\/sessions\/([^/]+)(\/readings)?$/);
    if (m && m[2] && init.method === "POST") {
      let accepted = 0;
      for (const r of body.readings) {
        const key = `${m[1]}:${r.sequence}`;
        if (!readings.has(key)) {
          readings.set(key, r);
          accepted++;
        }
      }
      return json(200, { accepted, duplicates: body.readings.length - accepted });
    }
    if (m && init.method === "PATCH") return json(200, { ...sessions.get(m[1]), endedAt: body.endedAt });
    return json(404, { detail: "not found" });
  };
  return { fetch, calls, readings };
}

const quiet = { log: () => {} };
const options = { apiUrl: "http://api:8080", sessionId: "s-1", day: "2026-03-01", batchSize: 100, delayMs: 0 };

test("creates the session, sends 288 readings in batches and closes the session", async () => {
  const api = fakeApi();

  const summary = await run({ ...options, fetch: api.fetch, logger: quiet });

  assert.deepEqual(summary, { sessionId: "s-1", readings: 288, accepted: 288, duplicates: 0 });
  assert.equal(api.readings.size, 288);
  assert.deepEqual(api.calls, [
    "GET /health/ready",
    "POST /sessions",
    "POST /sessions/s-1/readings",
    "POST /sessions/s-1/readings",
    "POST /sessions/s-1/readings",
    "PATCH /sessions/s-1",
  ]);
});

test("a second run sends the same sequences and adds nothing", async () => {
  const api = fakeApi();
  await run({ ...options, fetch: api.fetch, logger: quiet });

  const summary = await run({ ...options, fetch: api.fetch, logger: quiet });

  assert.deepEqual(summary, { sessionId: "s-1", readings: 288, accepted: 0, duplicates: 288 });
  assert.equal(api.readings.size, 288);
});

test("waits until the API is ready", async () => {
  let attempts = 0;
  const api = fakeApi();
  const flaky = async (url, init) => {
    if (new URL(url).pathname === "/health/ready" && ++attempts < 3) {
      return new Response("", { status: 503 });
    }
    return api.fetch(url, init);
  };

  await run({ ...options, fetch: flaky, logger: quiet, readyRetryMs: 1 });

  assert.equal(attempts, 3);
});

test("fails loudly on an API error such as a 409 conflict", async () => {
  const api = fakeApi();
  const conflicting = async (url, init) =>
    init?.method === "POST" && url.endsWith("/readings")
      ? new Response(JSON.stringify({ detail: "sequence 1 was already received with different content" }), { status: 409 })
      : api.fetch(url, init);

  await assert.rejects(run({ ...options, fetch: conflicting, logger: quiet }), /409.*sequence 1/);
});
