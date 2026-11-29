"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getEvent, getObservation, type EventCard, type ObservationDetail } from "@/lib/eventsApi";
import { EventCardView } from "./EventCardView";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorAlert, SkeletonLines } from "../Feedback";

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
    <main className="event-page mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6 sm:py-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
        <Link href="/events">
          <ArrowLeft aria-hidden="true" />
          Events and observations
        </Link>
      </Button>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {!card && !error && (
        <div className="space-y-4 rounded-xl p-6 ring-1 ring-border">
          <p className="text-sm text-muted-foreground">Loading…</p>
          <SkeletonLines lines={1} className="[&>*]:h-7 [&>*]:w-1/2" />
          <SkeletonLines lines={4} />
        </div>
      )}
      {card && <EventCardView card={card} details={details} />}
    </main>
  );
}
