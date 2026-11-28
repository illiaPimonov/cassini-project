import { formatUtc } from "@/lib/format";
import { NO_EVENT, type ObservationSummary } from "@/lib/eventsApi";
import { ProvenanceBadge } from "./ObservationDetails";

interface Props {
  items: ObservationSummary[];
  eventTitles: Record<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ObservationList({ items, eventTitles, selectedId, onSelect }: Props) {
  if (items.length === 0) return <p className="empty">No observations</p>;
  return (
    <ul className="observation-list" aria-label="Observations">
      {items.map((o) => (
        <li key={o.id} data-observation-id={o.id}>
          <button type="button" aria-pressed={o.id === selectedId} onClick={() => onSelect(o.id)}>
            <span>{formatUtc(o.interval.startAt)}</span>
            <ProvenanceBadge simulated={o.simulated} />
            <span className="muted">
              {o.sensorTypeName}
              {o.impulseTypeName ? ` · ${o.impulseTypeName}` : ""}
            </span>
            <span className={o.eventId ? "event-name" : "event-name muted"}>
              {o.eventId ? (eventTitles[o.eventId] ?? "Event") : NO_EVENT}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
