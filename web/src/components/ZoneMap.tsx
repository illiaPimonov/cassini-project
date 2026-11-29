"use client";

import { useEffect, useRef, useState } from "react";
import { CircleMarker, MapContainer, Polygon, Rectangle, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { LatLng, LatLngTuple } from "leaflet";
import { rectangleFromCorners, type Bounds } from "@/lib/bbox";
import { polygonBounds } from "@/lib/geometry";
import { KIND_LABELS, STATUS_COLORS } from "@/lib/format";
import { ZONE_STATUSES, type BboxTuple, type ZoneFeature } from "@/lib/types";

/** Cyan accent of the theme, used for the rectangle being drawn. */
const DRAW_COLOR = "#22d3ee";

export interface ZoneMapProps {
  zones: ZoneFeature[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onBoundsChange: (bounds: Bounds) => void;
  drawMode: boolean;
  onRectangleDrawn: (bbox: BboxTuple) => void;
  /** Rectangle drawn but not saved yet. */
  draft: BboxTuple | null;
  /** When set, the map fits these bounds (e.g. a zone opened by link). */
  focus?: MapFocus | null;
}

/** Leaflet bounds [[south, west], [north, east]]. */
export type MapFocus = [[number, number], [number, number]];

function FocusController({ focus }: { focus: MapFocus | null | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.fitBounds(focus, { padding: [24, 24] });
  }, [focus, map]);
  return null;
}

const UKRAINE_CENTER: LatLngTuple = [48.6, 31.2];
const UKRAINE_ZOOM = 6;
const TILE_URL = process.env.NEXT_PUBLIC_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

/** GeoJSON ring [lng, lat] -> Leaflet [lat, lng] */
const toLatLngs = (z: ZoneFeature): LatLngTuple[][] =>
  z.geometry.coordinates.map((ring) => ring.map(([lng, lat]) => [lat, lng] as LatLngTuple));

const bboxToLatLngBounds = ([w, s, e, n]: BboxTuple): [LatLngTuple, LatLngTuple] => [
  [s, w],
  [n, e],
];

function BoundsReporter({ onBoundsChange }: { onBoundsChange: ZoneMapProps["onBoundsChange"] }) {
  const map = useMap();
  const report = () => {
    const b = map.getBounds();
    onBoundsChange({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() });
  };
  useMapEvents({ moveend: report });
  // Report the initial view once the map is ready; later views come from moveend.
  useEffect(() => {
    map.whenReady(report);
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function RectangleDrawer({ active, onDrawn }: { active: boolean; onDrawn: ZoneMapProps["onRectangleDrawn"] }) {
  const map = useMap();
  const [first, setFirst] = useState<LatLng | null>(null);
  const [cursor, setCursor] = useState<LatLng | null>(null);

  useEffect(() => {
    map.getContainer().classList.toggle("drawing", active);
    if (!active) {
      setFirst(null);
      setCursor(null);
    }
  }, [active, map]);

  useMapEvents({
    click(e) {
      if (!active) return;
      if (!first) return setFirst(e.latlng);
      const bbox = rectangleFromCorners(first, e.latlng);
      setFirst(null);
      setCursor(null);
      if (bbox) onDrawn(bbox);
    },
    mousemove(e) {
      if (active && first) setCursor(e.latlng);
    },
  });

  if (!active || !first || !cursor) return null;
  return (
    <Rectangle
      bounds={[
        [first.lat, first.lng],
        [cursor.lat, cursor.lng],
      ]}
      pathOptions={{ color: DRAW_COLOR, dashArray: "4 4", interactive: false }}
    />
  );
}

/** Below this size on screen (px) a zone also gets a marker, so small zones stay visible when zoomed out. */
const SMALL_ZONE_PX = 6;

/** A marker at the centre of every zone that is too small to see as a polygon at the current zoom. */
function SmallZoneMarkers({ zones, selectedId, onSelect, drawMode }: {
  zones: ZoneFeature[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  drawMode: { current: boolean };
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  return (
    <>
      {zones.map((z) => {
        const [[s, w], [n, e]] = polygonBounds(z.geometry);
        const a = map.project([s, w], zoom);
        const b = map.project([n, e], zoom);
        if (Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) >= SMALL_ZONE_PX) return null;
        const color = STATUS_COLORS[z.properties.status];
        return (
          <CircleMarker
            key={`${z.id}:${z.properties.version}:${z.id === selectedId}`}
            center={[(s + n) / 2, (w + e) / 2]}
            radius={z.id === selectedId ? 8 : 6}
            className={`zone-marker zone-marker-${z.id}`}
            pathOptions={{ color, fillColor: color, fillOpacity: 0.7, weight: 2 }}
            eventHandlers={{ click: () => !drawMode.current && onSelect(z.id) }}
          >
            <Tooltip>{KIND_LABELS[z.properties.kind]} · {z.properties.status}</Tooltip>
          </CircleMarker>
        );
      })}
    </>
  );
}

/** Status colors of the zone polygons, floating over the map. */
function StatusLegend() {
  return (
    <div className="pointer-events-none absolute bottom-6 left-3 z-[1000] rounded-lg border border-border bg-popover/85 px-3 py-2 text-xs shadow-lg backdrop-blur-md">
      <p className="mb-1.5 text-[0.65rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">Zone status</p>
      <ul className="space-y-1">
        {ZONE_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-2 text-foreground/90">
            <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: STATUS_COLORS[s] }} />
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ZoneMap({ zones, selectedId, onSelect, onBoundsChange, drawMode, onRectangleDrawn, draft, focus }: ZoneMapProps) {
  const drawModeRef = useRef(drawMode);
  drawModeRef.current = drawMode;

  return (
    <div className="map relative h-full w-full" role="region" aria-label="Map of Ukraine">
    <MapContainer center={UKRAINE_CENTER} zoom={UKRAINE_ZOOM} className="map-inner h-full w-full">
      <TileLayer url={TILE_URL} attribution="&copy; OpenStreetMap contributors" />
      <BoundsReporter onBoundsChange={onBoundsChange} />
      <FocusController focus={focus} />
      <RectangleDrawer active={drawMode} onDrawn={onRectangleDrawn} />
      {zones.map((z) => {
        const selected = z.id === selectedId;
        const color = STATUS_COLORS[z.properties.status];
        return (
          <Polygon
            // Re-create the path when status/selection changes so className and style stay in sync.
            key={`${z.id}:${z.properties.version}:${selected}`}
            positions={toLatLngs(z)}
            // className is read only when Leaflet creates the path, so it is a constructor option, not a style.
            className={`zone-polygon zone-${z.id} zone-status-${z.properties.status}`}
            pathOptions={{
              color,
              fillColor: color,
              fillOpacity: selected ? 0.45 : 0.25,
              weight: selected ? 4 : 2,
            }}
            eventHandlers={{
              click: () => {
                if (!drawModeRef.current) onSelect(z.id);
              },
            }}
          >
            <Tooltip sticky>
              {KIND_LABELS[z.properties.kind]}
              {z.properties.isDemo ? " (demo)" : ""} · {z.properties.status}
            </Tooltip>
          </Polygon>
        );
      })}
      <SmallZoneMarkers zones={zones} selectedId={selectedId} onSelect={onSelect} drawMode={drawModeRef} />
      {draft && (
        <Rectangle bounds={bboxToLatLngBounds(draft)} pathOptions={{ color: DRAW_COLOR, fillOpacity: 0.12, dashArray: "6 4", interactive: false }} />
      )}
    </MapContainer>
    <StatusLegend />
    </div>
  );
}
