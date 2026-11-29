"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listEvents, type EventListItem } from "@/lib/eventsApi";
import { formatUtc } from "@/lib/format";
import { CalendarX2, Radio } from "lucide-react";
import { EmptyState, ErrorAlert, SkeletonLines } from "./Feedback";
import { sectionTitle } from "./Field";

type State = { status: "loading" } | { status: "loaded"; events: EventListItem[] } | { status: "error"; message: string };

/** Events that reference this zone, each opening its event card. */
export function ZoneEvents({ zoneId }: { zoneId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    listEvents(controller.signal)
      .then((all) => {
        if (!controller.signal.aborted) setState({ status: "loaded", events: all.filter((e) => e.zoneId === zoneId) });
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: e instanceof Error ? e.message : "Unexpected error." });
      });
    return () => controller.abort();
  }, [zoneId]);

  return (
    <section aria-label="Events of the zone" className="space-y-2">
      <h3 className={sectionTitle}>Events</h3>
      {state.status === "loading" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Loading events…</p>
          <SkeletonLines lines={2} />
        </div>
      )}
      {state.status === "error" && <ErrorAlert>Could not load events. {state.message}</ErrorAlert>}
      {state.status === "loaded" &&
        (state.events.length === 0 ? (
          <EmptyState icon={<CalendarX2 />}>No events for this zone.</EmptyState>
        ) : (
          <ul className="zone-events space-y-1.5">
            {state.events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-muted/30 px-2.5 py-2 text-sm">
                <Radio aria-hidden="true" className="size-3.5 text-primary" />
                <Link href={`/events/${e.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {e.title}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums"> · {formatUtc(e.occurredAt)}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
