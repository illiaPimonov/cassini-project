import { computeAggregates, formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import type { Reading } from "@/lib/telemetryApi";
import type { Window } from "@/lib/timeWindow";

export interface ReadingsViewProps {
  readings: Reading[];
  window: Window;
  unit: string;
}

export const windowLabel = (w: Window) => `${formatUtc(w.from)} – ${formatUtc(w.to)}`;

export function AggregatesPanel({ readings, window, unit }: ReadingsViewProps) {
  const agg = computeAggregates(readings);
  return (
    <section aria-label="Aggregates" className="panel" data-window-from={window.from} data-window-to={window.to}>
      <h2>Aggregates</h2>
      <p className="muted">{windowLabel(window)}</p>
      {agg ? (
        <dl className="aggregates">
          <div>
            <dt>Min</dt>
            <dd data-testid="agg-min">{`${formatValue(agg.min)} ${unit}`}</dd>
          </div>
          <div>
            <dt>Max</dt>
            <dd data-testid="agg-max">{`${formatValue(agg.max)} ${unit}`}</dd>
          </div>
          <div>
            <dt>Average</dt>
            <dd data-testid="agg-avg">{`${formatValue(agg.avg)} ${unit}`}</dd>
          </div>
          <div>
            <dt>Count</dt>
            <dd data-testid="agg-count">{agg.count}</dd>
          </div>
        </dl>
      ) : (
        <p className="empty">No measurements</p>
      )}
    </section>
  );
}
