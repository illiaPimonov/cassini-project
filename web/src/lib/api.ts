import { zonesBounds } from "./geometry";
import type { BboxTuple, Decision, SortOrder, ZoneCollection, ZoneDetail, ZoneFeature, ZoneKind, ZoneStatus } from "./types";

/** Browser-side prefix; the Next.js server proxies /api/* to the backend. */
const BASE = "/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** 409: the zone changed since the card was loaded; the card must be re-read. */
export class VersionConflictError extends ApiError {
  constructor(
    message: string,
    readonly currentVersion: number | undefined,
  ) {
    super(409, message);
    this.name = "VersionConflictError";
  }
}

interface Problem {
  title?: string;
  detail?: string;
  currentVersion?: number;
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "Network error: could not reach the server.");
  }

  if (response.ok) return (await response.json()) as T;

  let problem: Problem = {};
  try {
    problem = (await response.json()) as Problem;
  } catch {
    // Non-JSON error body (e.g. a proxy error page).
  }
  const message = problem.detail ?? problem.title ?? `Request failed with status ${response.status}.`;
  if (response.status === 409) throw new VersionConflictError(message, problem.currentVersion);
  throw new ApiError(response.status, message);
}

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export interface ZoneQuery {
  bbox: string;
  status?: ZoneStatus;
  sort: SortOrder;
}

export function fetchZones(query: ZoneQuery, signal?: AbortSignal): Promise<ZoneCollection> {
  const params = new URLSearchParams({ bbox: query.bbox, sort: query.sort });
  if (query.status) params.set("status", query.status);
  return request(`/zones?${params}`, { signal });
}

/** The whole WGS84 range, for the first view of the map. */
export const WORLD_BBOX = "-180,-90,180,90";

/** Leaflet bounds of all existing zones (first view of the map), or null when there are none. */
export async function fetchZoneExtent(signal?: AbortSignal): Promise<[[number, number], [number, number]] | null> {
  const all = await fetchZones({ bbox: WORLD_BBOX, sort: "newest" }, signal);
  return zonesBounds(all.features.map((f) => f.geometry));
}

export function getZone(id: string, signal?: AbortSignal): Promise<ZoneDetail> {
  return request(`/zones/${encodeURIComponent(id)}`, { signal });
}

export interface ZoneObservation {
  id: string;
  observedAt: string;
  soundType: string;
  sourceSystem: string;
  simulated: boolean;
}

export function getZoneObservations(id: string, signal: AbortSignal): Promise<ZoneObservation[]> {
  return request(`/zones/${encodeURIComponent(id)}/observations`, { signal, cache: "no-store" });
}

export interface NewZone {
  bbox: BboxTuple;
  kind: ZoneKind;
  observedAt: string;
  hypothesis: string;
}

export function createZone(zone: NewZone): Promise<ZoneFeature> {
  return request("/zones", postJson(zone));
}

export interface ReviewInput {
  decision: Decision;
  note: string | null;
  expectedVersion: number;
}

export function submitReview(zoneId: string, review: ReviewInput): Promise<ZoneDetail> {
  return request(`/zones/${encodeURIComponent(zoneId)}/reviews`, postJson(review));
}
