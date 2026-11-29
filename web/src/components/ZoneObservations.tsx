"use client";

import { useEffect, useState } from "react";
import { getZoneObservations, type ZoneObservation } from "@/lib/api";
import { getObservation, type ObservationDetail } from "@/lib/eventsApi";
import { formatUtc } from "@/lib/format";
import { ObservationDetails } from "./events/ObservationDetails";
import { AudioLines } from "lucide-react";
import { EmptyState, ErrorAlert, SkeletonLines } from "./Feedback";
import { sectionTitle } from "./Field";
import { DemoBadge } from "./StatusBadge";

type ObservationState =
  | { status: "loading" }
  | { status: "loaded"; rows: ZoneObservation[] }
  | { status: "error"; message: string };

function SelectedObservation({ id }: { id: string }) {
  const [observation, setObservation] = useState<ObservationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getObservation(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setObservation(result);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Unexpected error.");
        }
      });
    return () => controller.abort();
  }, [id]);

  return (
    <section aria-label="Observation details" className="zone-observation-details mt-3 overflow-x-auto rounded-lg border border-border bg-background/40 p-3">
      {!observation && !error && (
        <div className="space-y-2">
          <p role="status" className="text-xs text-muted-foreground">Loading details…</p>
          <SkeletonLines lines={4} />
        </div>
      )}
      {error && <ErrorAlert>Could not load the details. {error}</ErrorAlert>}
      {observation && <ObservationDetails observation={observation} />}
    </section>
  );
}

export function ZoneObservations({ zoneId }: { zoneId: string }) {
  const [state, setState] = useState<ObservationState>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = state.status === "loaded" ? selectedId ?? state.rows[0]?.id : undefined;

  useEffect(() => {
    const controller = new AbortController();
    getZoneObservations(zoneId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setState({ status: "loaded", rows });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            status: "error",
            message: error instanceof Error ? error.message : "Unexpected error.",
          });
        }
      });
    return () => controller.abort();
  }, [zoneId]);

  return (
    <section aria-label="Acoustic observations" className="space-y-2">
      <h3 className={sectionTitle}>Acoustic observations</h3>
      <p className="text-xs text-muted-foreground">From the acoustic sensors dispatched to the zone.</p>
      {state.status === "loading" && (
        <div className="space-y-2">
          <p role="status" className="text-xs text-muted-foreground">Loading observations…</p>
          <SkeletonLines lines={2} />
        </div>
      )}
      {state.status === "error" && <ErrorAlert>Could not load observations. {state.message}</ErrorAlert>}
      {state.status === "loaded" && (
        state.rows.length === 0 ? <EmptyState icon={<AudioLines />}>No acoustic observations.</EmptyState> : (
          <ul className="observation-list space-y-1.5">
            {state.rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-pressed={activeId === row.id}
                  onClick={() => setSelectedId(row.id)}
                  className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted/30 px-3 py-2 text-left text-sm ring-1 ring-border transition-colors outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-primary/10 aria-pressed:ring-primary/50"
                >
                  <AudioLines aria-hidden="true" className="size-4 text-primary" />
                  <strong className="font-medium">{row.soundType}</strong>
                  {row.simulated && <DemoBadge className="badge-synthetic">synthetic</DemoBadge>}
                  <span className="observation-meta basis-full text-xs text-muted-foreground">
                    <time dateTime={row.observedAt} className="tabular-nums">{formatUtc(row.observedAt)}</time> · {row.sourceSystem}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {activeId && <SelectedObservation key={activeId} id={activeId} />}
    </section>
  );
}
