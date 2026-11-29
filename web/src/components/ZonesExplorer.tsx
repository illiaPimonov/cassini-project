"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchZones, getZone } from "@/lib/api";
import { polygonBounds } from "@/lib/geometry";
import { toBboxParam, type Bounds } from "@/lib/bbox";
import { formatUtc, KIND_LABELS, STATUS_COLORS } from "@/lib/format";
import { createLatestRequest } from "@/lib/latestRequest";
import type { BboxTuple, ZoneFeature } from "@/lib/types";
import { CreateZoneForm } from "./CreateZoneForm";
import { ZoneCard } from "./ZoneCard";
import { ZoneFilters, type Filters } from "./ZoneFilters";
import { ZoneMapLazy } from "./ZoneMapLazy";
import type { MapFocus } from "./ZoneMap";

/** <paramref name="focusZoneId"/> (from /?zone=<id>) moves the map to that zone and opens its card. */
export function ZonesExplorer({ focusZoneId }: { focusZoneId?: string } = {}) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [filters, setFilters] = useState<Filters>({ status: "", sort: "newest" });
  const [refreshKey, setRefreshKey] = useState(0);
  const [zones, setZones] = useState<ZoneFeature[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [draft, setDraft] = useState<BboxTuple | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const latest = useRef(createLatestRequest());

  // Each map move or filter change starts a new request and aborts the previous one,
  // so an old response never replaces the current layer.
  useEffect(() => {
    if (!bounds) return;
    let cancelled = false;
    setLoading(true);
    latest.current
      .run((signal) =>
        fetchZones({ bbox: toBboxParam(bounds), sort: filters.sort, status: filters.status || undefined }, signal),
      )
      .then((result) => {
        if (cancelled || result.status === "aborted") return;
        setZones(result.value.features);
        setTruncated(result.value.truncated);
        setLoadError(null);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setLoadError(`Could not load zones: ${e instanceof Error ? e.message : "Unexpected error."}`);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bounds, filters, refreshKey]);

  useEffect(() => {
    if (!focusZoneId) return;
    const controller = new AbortController();
    getZone(focusZoneId, controller.signal)
      .then((zone) => {
        if (controller.signal.aborted) return;
        setFocus(polygonBounds(zone.geometry));
        setSelectedId(zone.id);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setLoadError(`Could not open zone ${focusZoneId}: ${e instanceof Error ? e.message : "Unexpected error."}`);
      });
    return () => controller.abort();
  }, [focusZoneId]);

  useEffect(() => {
    const request = latest.current;
    return () => request.abort();
  }, []);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  const onRectangleDrawn = useCallback((bbox: BboxTuple) => {
    setDrawMode(false);
    setDraft(bbox);
    setSelectedId(null);
  }, []);

  return (
    <div className="layout">
      <aside className="sidebar">
        <header>
          <h1>Zone map</h1>
          <p className="muted">Demonstration zones of snow, water and vegetation change. All data is synthetic.</p>
        </header>

        <ZoneFilters status={filters.status} sort={filters.sort} onChange={setFilters} />

        <div className="actions">
          <button
            type="button"
            aria-pressed={drawMode}
            onClick={() => {
              setDraft(null);
              setDrawMode((d) => !d);
            }}
          >
            {drawMode ? "Cancel drawing" : "Draw rectangle"}
          </button>
        </div>
        {drawMode && <p className="hint">Click two opposite corners on the map.</p>}

        {loadError && (
          <p role="alert" className="error">
            {loadError}
          </p>
        )}
        {truncated && <p className="warning">Showing the first 500 zones. Zoom in to see the rest.</p>}

        {draft && (
          <CreateZoneForm
            bbox={draft}
            onCancel={() => setDraft(null)}
            onCreated={(created) => {
              setDraft(null);
              setSelectedId(created.id);
              refresh();
            }}
          />
        )}

        {selectedId && !draft && (
          <ZoneCard key={selectedId} zoneId={selectedId} onChanged={refresh} onClose={() => setSelectedId(null)} />
        )}

        <h2 className="list-title">
          Zones in view {loading && <span className="muted">(loading…)</span>}
        </h2>
        {zones.length === 0 && !loading ? (
          <p className="muted">No zones in this area.</p>
        ) : (
          <ul aria-label="Zones in view" className="zone-list">
            {zones.map((z) => (
              <li key={z.id}>
                <button
                  type="button"
                  aria-current={z.id === selectedId}
                  onClick={() => {
                    setDraft(null);
                    setSelectedId(z.id);
                  }}
                >
                  <span className="dot" style={{ background: STATUS_COLORS[z.properties.status] }} />
                  {KIND_LABELS[z.properties.kind]}
                  {z.properties.isDemo && <span className="badge">Demo</span>}
                  <span className="muted">
                    {" "}
                    · {z.properties.status} · {formatUtc(z.properties.observedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <main className="map-wrap">
        <ZoneMapLazy
          zones={zones}
          selectedId={selectedId}
          onSelect={(id) => {
            setDraft(null);
            setSelectedId(id);
          }}
          onBoundsChange={setBounds}
          drawMode={drawMode}
          onRectangleDrawn={onRectangleDrawn}
          draft={draft}
          focus={focus}
        />
      </main>
    </div>
  );
}
