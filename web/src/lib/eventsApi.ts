import { request } from "./api";

export interface Interval {
  startAt: string;
  endAt: string;
  seconds: number;
}

export interface ObservationSummary {
  id: string;
  href: string;
  rawMessageId: string;
  eventId: string | null;
  simulated: boolean;
  sourceSystem: string;
  deviceExternalId: string;
  payloadFormat: string;
  decodeStatus: string;
  decoderVersion: string;
  sensorTypeName: string;
  interval: Interval;
  platformAt: string;
  impulseTypeName: string | null;
  impulseCount: number;
}

export interface ObservationPage {
  items: ObservationSummary[];
  nextCursor: string | null;
}

/** Levels and shares are raw codes; null = not available for this payload. */
export interface AcousticFeatures {
  clipping: boolean;
  startLevel: number;
  endLevel: number;
  peakLevel: number;
  peakOffsetMs: number;
  widthLeftMs: number | null;
  widthRightMs: number | null;
  lowShare: number;
  midShare: number;
  highShare: number | null;
  impulseType: number;
  impulseTypeName: string;
  dualExtraCount: number | null;
  periodicFirstPeakOffsetMs: number | null;
  periodicMeanPeriodMs: number | null;
  periodicImpulseCount: number | null;
  periodicMeanPeakLevel: number | null;
  periodicPeriodJitter: number | null;
  periodicMeanDurationMs: number | null;
  periodicDominantFreqHz: number | null;
}

export interface Impulse {
  seq: number;
  peakOffsetMs: number;
  peakAt: string;
  peakLevel: number;
  durationMs: number | null;
  durationMaxMs: number | null;
  attackMs: number | null;
  decayMs: number | null;
  dominantFreqHz: number | null;
  lowShare: number | null;
  midShare: number | null;
  highShare: number | null;
}

export interface RawMessage {
  id: string;
  sourceSystem: string;
  deviceExternalId: string;
  asset: string;
  platformAt: string;
  receivedAt: string;
  simulated: boolean;
  payloadFormat: string;
  decodeStatus: string;
  decodeError: string | null;
  decoderVersion: string | null;
  rawPayload: unknown;
}

/** Features of the external analyzer; levels are uncalibrated codes, only ms and Hz carry units; null = unknown. */
export interface AnalysisFeatures {
  peakContrast: number;
  peakPositionRatio: number;
  widthAsymmetryMs: number | null;
  impulseCount: number | null;
  maxImpulseLevel: number | null;
  meanImpulseLevel: number | null;
  impulseTimeSpanMs: number | null;
  meanDominantFreqHz: number | null;
}

/** Current analysis result: ok has features, failed an errorCode; stale was computed from an older decoding. */
export interface ObservationAnalysis {
  analyzerVersion: number;
  status: "ok" | "failed" | "stale";
  errorCode: string | null;
  features: AnalysisFeatures | null;
  decoderVersion: string;
  updatedAt: string;
}

export interface ObservationDetail {
  id: string;
  eventId: string | null;
  decoderVersion: string;
  sensorType: number;
  sensorTypeName: string;
  payloadHex: string;
  messageAt: string;
  startTimeMs: number;
  interval: Interval;
  warnings: string[];
  kineis: Record<string, unknown>;
  acoustic: AcousticFeatures | null;
  impulses: Impulse[];
  rawMessage: RawMessage;
  /** null for observations stored without an analysis. */
  analysis: ObservationAnalysis | null;
}

export interface ZoneSummary {
  id: string;
  href: string;
  kind: string;
  status: string;
  hypothesis: string;
  isDemo: boolean;
  version: number;
}

export interface EventCard {
  id: string;
  title: string;
  occurredAt: string;
  note: string | null;
  createdAt: string;
  zone: ZoneSummary | null;
  observations: ObservationSummary[];
}

export interface EventListItem {
  id: string;
  href: string;
  title: string;
  occurredAt: string;
  zoneId: string | null;
  createdAt: string;
  observationCount: number;
  /** Kind of the zone whose incident this is; null without a zone. */
  zoneKind: string | null;
}

export interface NewEvent {
  title: string;
  occurredAt: string;
  zoneId: string | null;
  note: string;
}

export interface ObservationFilter {
  simulated?: boolean;
  eventId?: string;
  unlinked?: boolean;
  limit?: number;
  cursor?: string;
}

export function listObservations(filter: ObservationFilter, signal?: AbortSignal): Promise<ObservationPage> {
  const params = new URLSearchParams();
  if (filter.simulated !== undefined) params.set("simulated", String(filter.simulated));
  if (filter.eventId) params.set("eventId", filter.eventId);
  if (filter.unlinked) params.set("unlinked", "true");
  if (filter.limit) params.set("limit", String(filter.limit));
  if (filter.cursor) params.set("cursor", filter.cursor);
  const query = params.toString();
  return request<ObservationPage>(`/observations${query ? `?${query}` : ""}`, { signal });
}

export const getObservation = (id: string, signal?: AbortSignal) =>
  request<ObservationDetail>(`/observations/${encodeURIComponent(id)}`, { signal });

export const getEvent = (id: string, signal?: AbortSignal) => request<EventCard>(`/events/${encodeURIComponent(id)}`, { signal });

export const listEvents = (signal?: AbortSignal) => request<EventListItem[]>("/events", { signal });

export const createEvent = (event: NewEvent) =>
  request<EventCard>("/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });

/** 409 (VersionConflictError) when the observation already belongs to another event. */
export const linkObservation = (eventId: string, observationId: string) =>
  request<{ eventId: string; observationId: string; changed: boolean }>(
    `/events/${encodeURIComponent(eventId)}/observations/${encodeURIComponent(observationId)}`,
    { method: "PUT" },
  );

/** Badge text for the origin of a packet; mock and real data must never look alike. */
export const provenanceLabel = (simulated: boolean) => (simulated ? "synthetic" : "real");

export const NO_EVENT = "No incident";
