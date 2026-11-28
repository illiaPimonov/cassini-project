import { request } from "./api";
import type { Window } from "./timeWindow";

export interface Device {
  id: string;
  label: string;
  sensorType: string;
  unit: string;
}

export interface Session {
  id: string;
  deviceId: string;
  startedAt: string;
  endedAt: string | null;
  readingCount: number;
}

export interface Reading {
  sequence: number;
  observedAt: string;
  receivedAt: string;
  value: number;
  data: Record<string, unknown>;
}

interface ReadingsPage {
  readings: Reading[];
  nextCursor: string | null;
}

const PAGE_SIZE = 1000;
/** Safety stop: a demo day is 288 readings. */
const MAX_PAGES = 50;

export const listDevices = (signal?: AbortSignal) => request<Device[]>("/devices", { signal });

export const listSessions = (signal?: AbortSignal) => request<Session[]>("/sessions", { signal });

/** All readings of the session in [from, to), sorted by observedAt then sequence (server order). */
export async function fetchReadings(
  { sessionId, window }: { sessionId: string; window: Window },
  signal?: AbortSignal,
): Promise<Reading[]> {
  const base = `/sessions/${encodeURIComponent(sessionId)}/readings?${new URLSearchParams({
    from: window.from,
    to: window.to,
    limit: String(PAGE_SIZE),
  })}`;
  const all: Reading[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url: string = cursor ? `${base}&${new URLSearchParams({ cursor })}` : base;
    const result: ReadingsPage = await request<ReadingsPage>(url, { signal });
    all.push(...result.readings);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return all;
}
