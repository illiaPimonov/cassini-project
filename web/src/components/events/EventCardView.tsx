import Link from "next/link";
import { KIND_LABELS, formatUtc } from "@/lib/format";
import type { EventCard, ObservationDetail } from "@/lib/eventsApi";
import type { ZoneKind } from "@/lib/types";
import { ObservationDetails } from "./ObservationDetails";
import { CalendarClock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { EmptyState, SkeletonLines } from "../Feedback";
import { sectionTitle } from "../Field";
import { KindIcon } from "../KindIcon";
import { DemoBadge, StatusBadge } from "../StatusBadge";

interface Props {
  card: EventCard;
  /** Details of the linked observations by ID; missing ones are still loading. */
  details: Record<string, ObservationDetail>;
}

export function EventCardView({ card, details }: Props) {
  return (
    <Card asChild className="event-card gap-5 p-5 sm:p-6">
      <article data-event-id={card.id}>
        <header className="space-y-3">
          <h2 className="text-2xl font-semibold tracking-tight">{card.title}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <CalendarClock aria-hidden="true" className="size-3.5" />
              Occurred
            </dt>
            <dd className="tabular-nums">{formatUtc(card.occurredAt)}</dd>
            {card.note && (
              <>
                <dt className="text-muted-foreground">Note</dt>
                <dd>{card.note}</dd>
              </>
            )}
          </dl>
        </header>

        <Separator />

        <section aria-label="Zone" className="space-y-2">
          <h3 className={sectionTitle}>Zone</h3>
          {card.zone ? (
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-background/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="space-y-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  <KindIcon kind={card.zone.kind} className="text-primary" />
                  {KIND_LABELS[card.zone.kind as ZoneKind] ?? card.zone.kind} ·{" "}
                  <StatusBadge status={card.zone.status}>{card.zone.status}</StatusBadge>
                  {card.zone.isDemo && <DemoBadge>demo</DemoBadge>}
                </span>
                <span className="block text-sm text-muted-foreground">{card.zone.hypothesis}</span>
              </p>
              <Button asChild variant="outline" size="sm" className="self-start sm:self-center">
                <Link href={`/?zone=${card.zone.id}`}>
                  <MapPin aria-hidden="true" />
                  Show zone on map
                </Link>
              </Button>
            </div>
          ) : (
            <EmptyState icon={<MapPin />}>No zone</EmptyState>
          )}
        </section>

        <Separator />

        <section aria-label="Acoustic" className="space-y-3">
          <h3 className={sectionTitle}>Acoustic ({card.observations.length})</h3>
          <p className="text-xs text-muted-foreground">Observations of the acoustic sensors dispatched to the zone.</p>
          {card.observations.length === 0 && <EmptyState>No acoustic observations from the dispatched sensors yet.</EmptyState>}
          {card.observations.map((o) =>
            details[o.id] ? (
              <ObservationDetails key={o.id} observation={details[o.id]} />
            ) : (
              <div key={o.id} className="space-y-2">
                <p className="text-sm text-muted-foreground">Loading {formatUtc(o.interval.startAt)}…</p>
                <SkeletonLines lines={3} />
              </div>
            ),
          )}
        </section>
      </article>
    </Card>
  );
}
