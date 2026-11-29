"use client";

import { MapContainer, Polygon, TileLayer } from "react-leaflet";
import type { LatLngTuple } from "leaflet";
import { polygonBounds } from "@/lib/geometry";
import type { PolygonGeometry } from "@/lib/types";

export interface ZoneMiniMapProps {
  zoneId: string;
  geometry: PolygonGeometry;
}

const TILE_URL = process.env.NEXT_PUBLIC_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ZONE_COLOR = "#22d3ee";

/** Small map of one zone polygon, fitted to it (incident page). */
export function ZoneMiniMap({ zoneId, geometry }: ZoneMiniMapProps) {
  const positions = geometry.coordinates.map((ring) => ring.map(([lng, lat]) => [lat, lng] as LatLngTuple));
  return (
    <MapContainer
      bounds={polygonBounds(geometry)}
      boundsOptions={{ padding: [28, 28] }}
      scrollWheelZoom={false}
      className="mini-map h-64 w-full rounded-lg ring-1 ring-border"
    >
      <TileLayer url={TILE_URL} attribution="&copy; OpenStreetMap contributors" />
      <Polygon
        positions={positions}
        className={`zone-polygon zone-${zoneId}`}
        pathOptions={{ color: ZONE_COLOR, fillColor: ZONE_COLOR, fillOpacity: 0.3, weight: 2 }}
      />
    </MapContainer>
  );
}
