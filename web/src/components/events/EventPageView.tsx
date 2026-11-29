"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getZone } from "@/lib/api";
import { getEvent, getObservation, type EventCard, type ObservationDetail } from "@/lib/eventsApi";
import type { ZoneDetail } from "@/lib/types";
import { ZoneMiniMapLazy } from "../ZoneMiniMapLazy";
import { ScenePreviews } from "../ScenePreviews";
import { sectionTitle } from "../Field";
import { EventCardView } from "./EventCardView";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorAlert, SkeletonLines } from "../Feedback";

/** One incident page: the incident, a mini-map of its zone and the full details of every assigned observation. */
export function EventPageView({ id }: { id: string }) {
  const [card, setCard] = useState<EventCard | null>(null);
  const [details, setDetails] = useState<Record<string, ObservationDetail>>({});
  const [zone, setZone] = useState<ZoneDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getEvent(id, controller.signal)
      .then(async (c) => {
        setCard(c);
        if (c.zone)
          getZone(c.zone.id, controller.signal)
            .then((z) => !controller.signal.aborted && setZone(z))
            .catch(() => {}); // the card still shows the zone summary without the mini-map
        const loaded = await Promise.all(c.observations.map((o) => getObservation(o.id, controller.signal)));
        setDetails(Object.fromEntries(loaded.map((o) => [o.id, o])));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load the incident.");
      });
    return () => controller.abort();
  }, [id]);

  return (
    <main className="event-page mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6 sm:py-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
        <Link href="/incidents">
          <ArrowLeft aria-hidden="true" />
          Incidents and observations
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
      {card && zone && (
        <section aria-label="Zone map" className="space-y-2">
          <h2 className={sectionTitle}>Zone on the map</h2>
          <ZoneMiniMapLazy zoneId={zone.id} geometry={zone.geometry} />
          {zone.properties.provenance && <ScenePreviews provenance={zone.properties.provenance} />}
        </section>
      )}
      {card && <EventCardView card={card} details={details} />}
    </main>
  );
}
