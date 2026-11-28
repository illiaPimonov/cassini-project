import type { Reading, Session } from "@/lib/telemetryApi";

export const WINDOW = { from: "2026-03-01T06:00:00Z", to: "2026-03-01T07:00:00Z" };

export function reading(sequence: number, minute: number, value: number): Reading {
  const observedAt = new Date(Date.parse("2026-03-01T06:00:00Z") + minute * 60_000).toISOString().replace(".000Z", "+00:00");
  return { sequence, observedAt, receivedAt: observedAt, value, data: {} };
}

export const session = (overrides: Partial<Session> = {}): Session => ({
  id: "s1",
  deviceId: "d1",
  startedAt: "2026-03-01T00:00:00+00:00",
  endedAt: "2026-03-02T00:00:00+00:00",
  readingCount: 288,
  ...overrides,
});
