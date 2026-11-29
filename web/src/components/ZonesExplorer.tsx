"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchZoneExtent, fetchZones, getZone } from "@/lib/api";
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
import { Layers, MapPinOff, MousePointerClick, SquareDashed, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, ErrorAlert, SkeletonLines } from "./Feedback";
import { KindIcon } from "./KindIcon";
import { DemoBadge, StatusBadge } from "./StatusBadge";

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

  // Without a zone in the URL the first view covers all existing zones (they may lie far from the default view).
  useEffect(() => {
    if (focusZoneId) return;
    const controller = new AbortController();
    fetchZoneExtent(controller.signal)
      .then((extent) => {
        if (!controller.signal.aborted && extent) setFocus(extent);
      })
      .catch(() => {
        // Keep the default view; the bbox request of the map reports load errors.
      });
    return () => controller.abort();
  }, [focusZoneId]);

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
    <div className="flex flex-col md:grid md:h-[calc(100dvh-3.5rem)] md:grid-cols-[minmax(340px,400px)_1fr] 2xl:grid-cols-[460px_1fr]">
      <aside className="order-2 space-y-4 border-border bg-sidebar/70 p-4 md:order-none md:overflow-y-auto md:border-r sm:p-5">
        <header className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight">Zone map</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Demonstration zones of snow, water and vegetation change. All data is synthetic.
          </p>
        </header>

        <Card size="sm" className="gap-3 px-3">
          <ZoneFilters status={filters.status} sort={filters.sort} onChange={setFilters} />
          <Button
            type="button"
            variant={drawMode ? "secondary" : "outline"}
            className={cn("w-full", drawMode && "text-primary ring-1 ring-primary/40")}
            aria-pressed={drawMode}
            onClick={() => {
              setDraft(null);
              setDrawMode((d) => !d);
            }}
          >
            {drawMode ? <X aria-hidden="true" /> : <SquareDashed aria-hidden="true" />}
            {drawMode ? "Cancel drawing" : "Draw rectangle"}
          </Button>
          {drawMode && (
            <p className="flex items-center gap-2 rounded-md bg-primary/10 px-2.5 py-2 text-xs text-primary">
              <MousePointerClick aria-hidden="true" className="size-4 shrink-0" />
              Click two opposite corners on the map.
            </p>
          )}
        </Card>

        {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
        {truncated && (
          <p className="flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            Showing the first 500 zones. Zoom in to see the rest.
          </p>
        )}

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

        <section className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Layers aria-hidden="true" className="size-4 text-primary" />
            Zones in view {loading && <span className="text-xs font-normal text-muted-foreground">(loading…)</span>}
            {!loading && zones.length > 0 && (
              <Badge variant="secondary" className="ml-auto tabular-nums">
                {zones.length}
              </Badge>
            )}
          </h2>
          {zones.length === 0 && !loading ? (
            <EmptyState icon={<MapPinOff />}>No zones in this area.</EmptyState>
          ) : (
            <>
              <ul aria-label="Zones in view" className="space-y-1.5">
                {zones.map((z) => (
                  <li key={z.id}>
                    <button
                      type="button"
                      data-zone-id={z.id}
                      aria-current={z.id === selectedId}
                      className="group flex w-full items-center gap-3 rounded-lg border border-transparent bg-card/50 px-3 py-2.5 text-left text-sm ring-1 ring-border transition-colors outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:bg-primary/10 aria-[current=true]:ring-primary/50"
                      onClick={() => {
                        setDraft(null);
                        setSelectedId(z.id);
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full ring-4 ring-white/5"
                        style={{ background: STATUS_COLORS[z.properties.status], boxShadow: `0 0 10px ${STATUS_COLORS[z.properties.status]}` }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 font-medium">
                          <KindIcon kind={z.properties.kind} className="text-muted-foreground group-aria-[current=true]:text-primary" />
                          {KIND_LABELS[z.properties.kind]}
                          {z.properties.isDemo && <DemoBadge>Demo</DemoBadge>}
                        </span>
                        <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <StatusBadge status={z.properties.status} className="h-4.5 px-1.5 text-[0.7rem]" />
                          <span className="tabular-nums">{formatUtc(z.properties.observedAt)}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {loading && zones.length === 0 && <SkeletonLines lines={3} className="[&>*]:h-11 [&>*]:w-full" />}
            </>
          )}
        </section>
      </aside>

      <main className="relative order-1 h-[55vh] min-h-[320px] md:order-none md:h-auto">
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
