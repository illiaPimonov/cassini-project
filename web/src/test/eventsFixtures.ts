import type { EventCard, ObservationDetail, ObservationSummary } from "@/lib/eventsApi";

export function summary(id: string, overrides: Partial<ObservationSummary> = {}): ObservationSummary {
  return {
    id,
    href: `/observations/${id}`,
    rawMessageId: `raw-${id}`,
    eventId: null,
    simulated: true,
    sourceSystem: "cassini-mock",
    deviceExternalId: "mock-device-001",
    payloadFormat: "v2",
    decodeStatus: "decoded",
    decoderVersion: "mvp-kineis-v2/1",
    sensorTypeName: "acoustic",
    interval: { startAt: "2026-11-28T10:03:20+00:00", endAt: "2026-11-28T10:04:20+00:00", seconds: 60 },
    platformAt: "2026-11-28T10:05:00+00:00",
    impulseTypeName: "dual",
    impulseCount: 2,
    ...overrides,
  };
}

export function observation(id: string, overrides: Partial<ObservationDetail> = {}): ObservationDetail {
  return {
    id,
    eventId: null,
    decoderVersion: "mvp-kineis-v2/1",
    sensorType: 0,
    sensorTypeName: "acoustic",
    payloadHex: "0c35000507b20fa3ffc0c8a52064b441be86e01d",
    messageAt: "2026-11-28T10:04:58+00:00",
    startTimeMs: 200000,
    interval: { startAt: "2026-11-28T10:03:20+00:00", endAt: "2026-11-28T10:04:20+00:00", seconds: 60 },
    warnings: [],
    kineis: {},
    acoustic: {
      clipping: false, startLevel: 20, endLevel: 30, peakLevel: 200, peakOffsetMs: 16000, widthLeftMs: null, widthRightMs: 800,
      lowShare: 10, midShare: 20, highShare: 33, impulseType: 2, impulseTypeName: "dual", dualExtraCount: 1,
      periodicFirstPeakOffsetMs: null, periodicMeanPeriodMs: null, periodicImpulseCount: null, periodicMeanPeakLevel: null,
      periodicPeriodJitter: null, periodicMeanDurationMs: null, periodicDominantFreqHz: null,
    },
    impulses: [
      { seq: 1, peakOffsetMs: 1600, peakAt: "2026-11-28T10:03:21.6+00:00", peakLevel: 180, durationMs: null, durationMaxMs: 128,
        attackMs: null, decayMs: null, dominantFreqHz: 1000, lowShare: null, midShare: null, highShare: null },
      { seq: 2, peakOffsetMs: 32000, peakAt: "2026-11-28T10:03:52+00:00", peakLevel: 220, durationMs: null, durationMaxMs: null,
        attackMs: null, decayMs: null, dominantFreqHz: null, lowShare: null, midShare: null, highShare: null },
    ],
    analysis: {
      analyzerVersion: 1, status: "ok", errorCode: null, decoderVersion: "mvp-kineis-v2/1",
      updatedAt: "2026-11-28T10:05:01+00:00",
      features: {
        peakContrast: 170, peakPositionRatio: 16000 / 60000, widthAsymmetryMs: null, impulseCount: 2, maxImpulseLevel: 220,
        meanImpulseLevel: 200, impulseTimeSpanMs: 30400, meanDominantFreqHz: 1000,
      },
    },
    rawMessage: {
      id: `raw-${id}`, sourceSystem: "cassini-mock", deviceExternalId: "mock-device-001", asset: "mock",
      platformAt: "2026-11-28T10:05:00+00:00", receivedAt: "2026-11-28T10:05:01+00:00", simulated: true,
      payloadFormat: "v2", decodeStatus: "decoded", decodeError: null, decoderVersion: "mvp-kineis-v2/1", rawPayload: {},
    },
    ...overrides,
  };
}

export function eventCard(id: string, overrides: Partial<EventCard> = {}): EventCard {
  return {
    id,
    title: `Event ${id}`,
    occurredAt: "2026-11-28T10:00:00+00:00",
    note: null,
    createdAt: "2026-11-28T10:10:00+00:00",
    zone: null,
    observations: [],
    ...overrides,
  };
}
