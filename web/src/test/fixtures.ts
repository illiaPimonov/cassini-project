import type { ZoneDetail, ZoneFeature, ZoneStatus } from "@/lib/types";

export function feature(id: string, overrides: Partial<ZoneFeature["properties"]> = {}): ZoneFeature {
  return {
    type: "Feature",
    id,
    geometry: { type: "Polygon", coordinates: [[[30, 50], [31, 50], [31, 51], [30, 51], [30, 50]]] },
    properties: {
      kind: "snow",
      hypothesis: `Hypothesis ${id}`,
      observedAt: "2026-01-15T09:00:00+00:00",
      status: "pending",
      version: 1,
      isDemo: false,
      ...overrides,
    },
  };
}

export function detail(
  id: string,
  { status = "pending", version = 1, reviews = [], ...rest }: Partial<ZoneDetail["properties"]> & { status?: ZoneStatus } = {},
): ZoneDetail {
  const f = feature(id, { status, version, ...rest });
  return { ...f, properties: { ...f.properties, reviews } };
}
