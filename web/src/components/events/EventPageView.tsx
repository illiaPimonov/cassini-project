"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getEvent, getObservation, type EventCard, type ObservationDetail } from "@/lib/eventsApi";
import { EventCardView } from "./EventCardView";

/** One event card: the event, its zone and the full details of every linked observation, read through the API. */
export function EventPageView({ id }: { id: string }) {
  const [card, setCard] = useState<EventCard | null>(null);
  const [details, setDetails] = useState<Record<string, ObservationDetail>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getEvent(id, controller.signal)
      .then(async (c) => {
        setCard(c);
        const loaded = await Promise.all(c.observations.map((o) => getObservation(o.id, controller.signal)));
        setDetails(Object.fromEntries(loaded.map((o) => [o.id, o])));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load the event.");
      });
    return () => controller.abort();
  }, [id]);

  return (
    <main className="event-page">
      <p>
        <Link href="/events">← Events and observations</Link>
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!card && !error && <p className="muted">Loading…</p>}
      {card && <EventCardView card={card} details={details} />}
    </main>
  );
}
