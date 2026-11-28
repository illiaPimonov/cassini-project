import { computeAggregates, formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import { windowLabel, type ReadingsViewProps } from "./AggregatesPanel";

const W = 800;
const H = 260;
const PAD = { left: 56, right: 16, top: 16, bottom: 32 };

/** Line chart whose x axis spans exactly the selected window [from, to). */
export function ReadingsChart({ readings, window, unit }: ReadingsViewProps) {
  const agg = computeAggregates(readings);
  if (!agg) {
    return (
      <section className="panel" aria-label="Readings chart">
        <p className="empty">No measurements</p>
      </section>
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

  return (
    <section className="panel" aria-label="Readings chart">
      <svg
        role="img"
        aria-label={`Chart of ${readings.length} readings ${windowLabel(window)}`}
        viewBox={`0 0 ${W} ${H}`}
        className="chart"
        data-window-from={window.from}
        data-window-to={window.to}
      >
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
        <polyline className="series" points={points.map((p) => `${p.cx},${p.cy}`).join(" ")} />
        {points.map((p) => (
          <circle key={p.sequence} data-sequence={p.sequence} cx={p.cx} cy={p.cy} r={2.5} className="point" />
        ))}
      </svg>
    </section>
  );
}
