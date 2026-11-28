import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDay, chunk } from "../src/session.js";

const config = { sessionId: "d3e0c001-0000-4000-8000-000000000001", day: "2026-03-01" };

test("a day has 288 readings, five minutes apart, sequences 1..288", () => {
  const { readings } = buildDay(config);

  assert.equal(readings.length, 288);
  assert.deepEqual(readings.map((r) => r.sequence), Array.from({ length: 288 }, (_, i) => i + 1));
  assert.equal(readings[0].observedAt, "2026-03-01T00:00:00Z");
  assert.equal(readings[1].observedAt, "2026-03-01T00:05:00Z");
  assert.equal(readings.at(-1).observedAt, "2026-03-01T23:55:00Z");
});

test("the session covers [day 00:00, next day 00:00) so every reading is inside it", () => {
  const { session, endedAt } = buildDay(config);

  assert.deepEqual(session, {
    id: config.sessionId,
    deviceId: "d3e0b001-0000-4000-8000-000000000001",
    startedAt: "2026-03-01T00:00:00Z",
  });
  assert.equal(endedAt, "2026-03-02T00:00:00Z");
});

test("the day is reproducible: a re-run produces identical readings", () => {
  assert.deepEqual(buildDay(config), buildDay(config));
});

test("values look like relative humidity with two decimals and extra card data", () => {
  for (const r of buildDay(config).readings) {
    assert.ok(r.value >= 0 && r.value <= 100, `value ${r.value}`);
    assert.equal(Math.round(r.value * 100) / 100, r.value);
    assert.equal(typeof r.data.temperatureC, "number");
    assert.equal(typeof r.data.battery, "number");
  }
});

test("rejects a malformed day", () => {
  assert.throws(() => buildDay({ ...config, day: "01.03.2026" }), /DEMO_DAY/);
});

test("chunk splits batches without exceeding the API limit", () => {
  const items = Array.from({ length: 288 }, (_, i) => i);

  assert.deepEqual(chunk(items, 100).map((c) => c.length), [100, 100, 88]);
  assert.deepEqual(chunk(items, 500).map((c) => c.length), [288]);
  assert.throws(() => chunk(items, 501), /500/);
});
