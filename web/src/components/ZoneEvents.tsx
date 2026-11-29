"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listEvents, type EventListItem } from "@/lib/eventsApi";
import { formatUtc } from "@/lib/format";
import { CalendarX2, Siren } from "lucide-react";
import { EmptyState, ErrorAlert, SkeletonLines } from "./Feedback";
import { sectionTitle } from "./Field";

type State = { status: "loading" } | { status: "loaded"; incident: EventListItem | null } | { status: "error"; message: string };

export const observationCount = (n: number, what = "observation") => `${n} ${what}${n === 1 ? "" : "s"}`;

/** The incident of this zone (a zone has at most one), opening the incident page. */
export function ZoneEvents({ zoneId }: { zoneId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    listEvents(controller.signal)
      .then((all) => {
        if (!controller.signal.aborted) setState({ status: "loaded", incident: all.find((e) => e.zoneId === zoneId) ?? null });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: e instanceof Error ? e.message : "Unexpected error." });
      });
    return () => controller.abort();
  }, [zoneId]);

  return (
    <section aria-label="Incident of the zone" className="space-y-2">
      <h3 className={sectionTitle}>Incident</h3>
      {state.status === "loading" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Loading the incident…</p>
          <SkeletonLines lines={1} />
        </div>
      )}
      {state.status === "error" && <ErrorAlert>Could not load the incident. {state.message}</ErrorAlert>}
      {state.status === "loaded" &&
        (state.incident === null ? (
          <EmptyState icon={<CalendarX2 />}>No incident for this zone.</EmptyState>
        ) : (
          <p className="zone-incident flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-muted/30 px-2.5 py-2 text-sm">
            <Siren aria-hidden="true" className="size-3.5 text-primary" />
            <Link
              href={`/incidents/${state.incident.id}`}
              className="font-mono font-medium text-primary underline-offset-4 hover:underline"
            >
              {state.incident.title}
            </Link>
            <span className="text-xs text-muted-foreground tabular-nums">
              {" "}
              · {formatUtc(state.incident.occurredAt)} · {observationCount(state.incident.observationCount, "acoustic observation")}
            </span>
          </p>
        ))}
    </section>
  );
}
