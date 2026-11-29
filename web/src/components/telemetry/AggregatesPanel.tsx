import { computeAggregates, formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import type { Reading } from "@/lib/telemetryApi";
import type { Window } from "@/lib/timeWindow";
import { Card } from "@/components/ui/card";
import { EmptyState } from "../Feedback";

export interface ReadingsViewProps {
  readings: Reading[];
  window: Window;
  unit: string;
}

export const windowLabel = (w: Window) => `${formatUtc(w.from)} – ${formatUtc(w.to)}`;

const tile = "rounded-lg border border-border bg-background/40 px-3 py-2.5";
const tileLabel = "text-[0.7rem] font-medium tracking-[0.12em] text-muted-foreground uppercase";
const tileValue = "mt-1 text-xl font-semibold tabular-nums text-foreground";

export function AggregatesPanel({ readings, window, unit }: ReadingsViewProps) {
  const agg = computeAggregates(readings);
  return (
    <Card asChild className="gap-3 p-4">
      <section aria-label="Aggregates" data-window-from={window.from} data-window-to={window.to}>
        <header className="space-y-0.5">
          <h2 className="text-sm font-semibold">Aggregates</h2>
          <p className="text-xs text-muted-foreground tabular-nums">{windowLabel(window)}</p>
        </header>
        {agg ? (
          <dl className="aggregates grid grid-cols-2 gap-2.5">
            <div className={tile}>
              <dt className={tileLabel}>Min</dt>
              <dd className={tileValue} data-testid="agg-min">{`${formatValue(agg.min)} ${unit}`}</dd>
            </div>
            <div className={tile}>
              <dt className={tileLabel}>Max</dt>
              <dd className={tileValue} data-testid="agg-max">{`${formatValue(agg.max)} ${unit}`}</dd>
            </div>
            <div className={tile}>
              <dt className={tileLabel}>Average</dt>
              <dd className={`${tileValue} text-primary`} data-testid="agg-avg">{`${formatValue(agg.avg)} ${unit}`}</dd>
            </div>
            <div className={tile}>
              <dt className={tileLabel}>Count</dt>
              <dd className={tileValue} data-testid="agg-count">{agg.count}</dd>
            </div>
          </dl>
        ) : (
          <EmptyState>No measurements</EmptyState>
        )}
      </section>
    </Card>
  );
}
