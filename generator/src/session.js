/** Virtual humidity sensor seeded by the API migrations. */
export const DEMO_DEVICE_ID = "d3e0b001-0000-4000-8000-000000000001";
export const API_MAX_BATCH = 500;

const STEP_MS = 5 * 60_000;
const READINGS_PER_DAY = 288;

const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
const round2 = (v) => Math.round(v * 100) / 100;

/** Small deterministic PRNG (mulberry32) so every run produces the same "noise". */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedFrom = (text) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

/**
 * One reproducible synthetic day: a session [day 00:00Z, next day 00:00Z) with 288 readings,
 * every five minutes, sequences 1..288. The same inputs always give the same readings,
 * so a re-run is a safe repeat for the API.
 */
export function buildDay({ sessionId, day, deviceId = DEMO_DEVICE_ID }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
    throw new Error(`DEMO_DAY must be a date like 2026-03-01, got "${day}".`);
  }
  const start = Date.parse(`${day}T00:00:00Z`);
  const random = prng(seedFrom(`${sessionId}:${day}`));

  const readings = Array.from({ length: READINGS_PER_DAY }, (_, i) => {
    const phase = (i / READINGS_PER_DAY) * 2 * Math.PI;
    // Humidity peaks before dawn and dips in the afternoon; temperature does the opposite.
    const humidity = 62 + 14 * Math.cos(phase - Math.PI / 6) + (random() - 0.5) * 3;
    const temperature = 8 - 6 * Math.cos(phase - Math.PI / 6) + (random() - 0.5);
    return {
      sequence: i + 1,
      observedAt: iso(start + i * STEP_MS),
      value: round2(Math.min(100, Math.max(0, humidity))),
      data: { temperatureC: round2(temperature), battery: 100 - Math.floor(i / 48) },
    };
  });

  return {
    session: { id: sessionId, deviceId, startedAt: iso(start) },
    readings,
    endedAt: iso(start + READINGS_PER_DAY * STEP_MS),
  };
}

export function chunk(items, size) {
  if (size < 1 || size > API_MAX_BATCH) throw new Error(`Batch size must be between 1 and ${API_MAX_BATCH}.`);
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
