import Link from "next/link";
import { KIND_LABELS, formatUtc } from "@/lib/format";
import type { EventCard, ObservationDetail } from "@/lib/eventsApi";
import type { ZoneKind } from "@/lib/types";
import { ObservationDetails } from "./ObservationDetails";

interface Props {
  card: EventCard;
  /** Details of the linked observations by ID; missing ones are still loading. */
  details: Record<string, ObservationDetail>;
}

export function EventCardView({ card, details }: Props) {
  return (
    <article className="card event-card" data-event-id={card.id}>
      <h2>{card.title}</h2>
      <dl>
        <dt>Occurred</dt>
        <dd>{formatUtc(card.occurredAt)}</dd>
        {card.note && (
          <>
            <dt>Note</dt>
            <dd>{card.note}</dd>
          </>
        )}
      </dl>

      <section aria-label="Zone">
        <h3>Zone</h3>
        {card.zone ? (
          <p>
            {KIND_LABELS[card.zone.kind as ZoneKind] ?? card.zone.kind} · {card.zone.status}
            {card.zone.isDemo && <span className="badge">demo</span>}
            <br />
            <span className="muted">{card.zone.hypothesis}</span>
            <br />
            <Link href={`/?zone=${card.zone.id}`}>Show zone on map</Link>
          </p>
        ) : (
          <p className="muted">No zone</p>
        )}
      </section>

      <section aria-label="Observations of the event">
        <h3>Observations ({card.observations.length})</h3>
        {card.observations.length === 0 && <p className="muted">No observations linked yet.</p>}
        {card.observations.map((o) =>
          details[o.id] ? (
            <ObservationDetails key={o.id} observation={details[o.id]} />
          ) : (
            <p key={o.id} className="muted">
              Loading {formatUtc(o.interval.startAt)}…
            </p>
          ),
        )}
      </section>
    </article>
  );
}
