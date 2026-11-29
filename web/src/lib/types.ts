export const ZONE_STATUSES = ["pending", "confirmed", "rejected", "inconclusive"] as const;
export type ZoneStatus = (typeof ZONE_STATUSES)[number];

export const DECISIONS = ["confirmed", "rejected", "inconclusive"] as const;
export type Decision = (typeof DECISIONS)[number];

export const ZONE_KINDS = ["snow", "water", "vegetation"] as const;
export type ZoneKind = (typeof ZONE_KINDS)[number];

export type SortOrder = "newest" | "oldest";

/** GeoJSON Polygon; positions are [longitude, latitude]. */
export interface PolygonGeometry {
  type: "Polygon";
  coordinates: number[][][];
}

export interface ZoneProperties {
  kind: ZoneKind;
  hypothesis: string;
  observedAt: string;
  status: ZoneStatus;
  version: number;
  isDemo: boolean;
  /** Where the geometry came from (e.g. two Copernicus Sentinel-2 scenes); null for hand-drawn zones. */
  provenance?: ZoneProvenanceInfo | null;
}

export interface ZoneProvenanceInfo {
  scenario?: string;
  source: string;
  sceneIds: string[];
  dates: string[];
  bbox?: number[];
  crs?: string;
  method?: string;
  synthetic: boolean;
  algorithmVersion?: number;
  attribution?: string;
  /** Case of a multi-case demo (e.g. crimea-04) and its place name. */
  case?: string;
  place?: string;
  /** Real frame the simulated "after" frame was copied from. */
  sourceSceneId?: string;
  /** Web paths of the true-colour previews. */
  previews?: { before: string; after: string };
}

export interface ZoneFeature {
  type: "Feature";
  id: string;
  geometry: PolygonGeometry;
  properties: ZoneProperties;
}

export interface ZoneCollection {
  type: "FeatureCollection";
  features: ZoneFeature[];
  truncated: boolean;
}

export interface Review {
  id: string;
  decision: Decision;
  note: string | null;
  reviewedAt: string;
  zoneVersion: number;
}

export interface ZoneDetail extends ZoneFeature {
  properties: ZoneProperties & { reviews: Review[] };
}

/** [west, south, east, north] */
export type BboxTuple = [number, number, number, number];
