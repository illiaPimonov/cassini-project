import { computeAggregates, formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import { windowLabel, type ReadingsViewProps } from "./AggregatesPanel";
import { Card } from "@/components/ui/card";
import { EmptyState } from "../Feedback";

const W = 800;
const H = 260;
const PAD = { left: 56, right: 16, top: 16, bottom: 32 };

/** Line chart whose x axis spans exactly the selected window [from, to). */
export function ReadingsChart({ readings, window, unit }: ReadingsViewProps) {
  const agg = computeAggregates(readings);
  if (!agg) {
    return (
      <Card asChild className="gap-3 p-4">
        <section aria-label="Readings chart">
          <EmptyState className="min-h-40 justify-center">No measurements</EmptyState>
        </section>
      </Card>
    );
  }

  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const span = agg.max - agg.min || 1;
  const lo = agg.min - span * 0.1;
  const hi = agg.max + span * 0.1;
  const x = (iso: string) => PAD.left + ((Date.parse(iso) - from) / (to - from)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);
  const points = readings.map((r) => ({ sequence: r.sequence, cx: x(r.observedAt), cy: y(r.value) }));
  const line = points.map((p) => `${p.cx},${p.cy}`).join(" ");
  const base = H - PAD.bottom;
  const area = points.length > 0 ? `${points[0].cx},${base} ${line} ${points[points.length - 1].cx},${base}` : "";
  /** Horizontal guide lines: decorative, no labels beyond the existing min/max ticks. */
  const grid = [0, 0.25, 0.5, 0.75, 1].map((t) => PAD.top + t * (H - PAD.top - PAD.bottom));

  return (
    <Card asChild className="gap-3 p-4">
    <section aria-label="Readings chart">
      <svg
        role="img"
        aria-label={`Chart of ${readings.length} readings ${windowLabel(window)}`}
        viewBox={`0 0 ${W} ${H}`}
        className="chart block h-auto w-full"
        data-window-from={window.from}
        data-window-to={window.to}
      >
        <defs>
          <linearGradient id="readings-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {grid.map((gy) => (
          <line key={gy} x1={PAD.left} y1={gy} x2={W - PAD.right} y2={gy} className="gridline" />
        ))}
        <line x1={PAD.left} y1={H - PAD.bottom} x2={W - PAD.right} y2={H - PAD.bottom} className="axis" />
        <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={H - PAD.bottom} className="axis" />
        <text x={PAD.left - 6} y={y(agg.max) + 4} textAnchor="end" className="tick">
          {formatValue(agg.max)}
        </text>
        <text x={PAD.left - 6} y={y(agg.min) + 4} textAnchor="end" className="tick">
          {formatValue(agg.min)}
        </text>
        <text x={PAD.left - 6} y={PAD.top - 4} textAnchor="end" className="tick">
          {unit}
        </text>
        <text x={PAD.left} y={H - 10} className="tick">
          {formatUtc(window.from)}
        </text>
        <text x={W - PAD.right} y={H - 10} textAnchor="end" className="tick">
          {formatUtc(window.to)}
        </text>
        {area && <polygon className="area" points={area} />}
        <polyline className="series" points={line} />
        {points.map((p) => (
          <circle key={p.sequence} data-sequence={p.sequence} cx={p.cx} cy={p.cy} r={2.5} className="point" />
        ))}
      </svg>
    </section>
    </Card>
  );
}
