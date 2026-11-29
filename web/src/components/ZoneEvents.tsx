"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listEvents, type EventListItem } from "@/lib/eventsApi";
import { formatUtc } from "@/lib/format";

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
    <section aria-label="Events of the zone">
      <h3>Events</h3>
      {state.status === "loading" && <p className="muted">Loading events…</p>}
      {state.status === "error" && (
        <p role="alert" className="error">
          Could not load events. {state.message}
        </p>
      )}
      {state.status === "loaded" &&
        (state.events.length === 0 ? (
          <p className="muted">No events for this zone.</p>
        ) : (
          <ul className="zone-events">
            {state.events.map((e) => (
              <li key={e.id}>
                <Link href={`/events/${e.id}`}>{e.title}</Link>
                <span className="muted"> · {formatUtc(e.occurredAt)}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
