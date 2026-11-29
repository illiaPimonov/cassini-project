import { formatUtc } from "@/lib/format";
import { NO_EVENT, type ObservationSummary } from "@/lib/eventsApi";
import { ProvenanceBadge } from "./ObservationDetails";
import { AudioWaveform, Link2, Link2Off } from "lucide-react";
import { EmptyState } from "../Feedback";

interface Props {
  items: ObservationSummary[];
  eventTitles: Record<string, string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ObservationList({ items, eventTitles, selectedId, onSelect }: Props) {
  if (items.length === 0) return <EmptyState icon={<AudioWaveform />}>No observations</EmptyState>;
  return (
    <ul className="observation-list space-y-1.5" aria-label="Observations">
      {items.map((o) => (
        <li key={o.id} data-observation-id={o.id}>
          <button
            type="button"
            aria-pressed={o.id === selectedId}
            onClick={() => onSelect(o.id)}
            className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-lg bg-card/60 px-3 py-2.5 text-left text-sm ring-1 ring-border transition-colors outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-primary/10 aria-pressed:ring-primary/50"
          >
            <span className="font-medium tabular-nums">{formatUtc(o.interval.startAt)}</span>
            <ProvenanceBadge simulated={o.simulated} />
            <span className="text-xs text-muted-foreground">
              {o.sensorTypeName}
              {o.impulseTypeName ? ` · ${o.impulseTypeName}` : ""}
            </span>
            <span
              className={
                o.eventId
                  ? "event-name flex items-center gap-1 justify-self-end text-xs text-primary"
                  : "event-name muted flex items-center gap-1 justify-self-end text-xs text-muted-foreground"
              }
            >
              {o.eventId ? <Link2 aria-hidden="true" className="size-3" /> : <Link2Off aria-hidden="true" className="size-3" />}
              {o.eventId ? (eventTitles[o.eventId] ?? "Incident") : NO_EVENT}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
