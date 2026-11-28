/** Half-open window [from, to) as ISO 8601 UTC strings. */
export interface Window {
  from: string;
  to: string;
}

const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

/** ISO timestamp -> datetime-local value in UTC ("2026-03-01T06:00"). */
export const toInputValue = (value: string) => new Date(value).toISOString().slice(0, 16);

/** datetime-local value entered as UTC -> ISO ("2026-03-01T06:00:00Z"). */
export const fromInputValue = (value: string) => `${value}:00Z`;

/**
 * The session interval rounded outward to whole minutes (inputs have minute precision),
 * ending at the next minute after `now` while the session is open.
 */
export function defaultWindow(session: { startedAt: string; endedAt: string | null }, now = new Date()): Window {
  const start = Math.floor(new Date(session.startedAt).getTime() / MINUTE) * MINUTE;
  const endMs = session.endedAt ? new Date(session.endedAt).getTime() : now.getTime() + 1;
  const end = Math.ceil(endMs / MINUTE) * MINUTE;
  return { from: iso(start), to: iso(end) };
}

export function validateWindow(w: Window): string | null {
  if (!w.from || !w.to) return "From and To are required.";
  if (new Date(w.from).getTime() >= new Date(w.to).getTime()) return "From must be earlier than To.";
  return null;
}

/** Keeps readings with from <= observedAt < to. */
export function filterWindow<T extends { observedAt: string }>(readings: readonly T[], w: Window): T[] {
  const from = new Date(w.from).getTime();
  const to = new Date(w.to).getTime();
  return readings.filter((r) => {
    const t = new Date(r.observedAt).getTime();
    return t >= from && t < to;
  });
}
