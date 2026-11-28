import { formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import { windowLabel, type ReadingsViewProps } from "./AggregatesPanel";

export function ReadingsTable({ readings, window, unit }: ReadingsViewProps) {
  if (readings.length === 0) {
    return (
      <section className="panel" aria-label="Readings table">
        <p className="empty">No measurements</p>
      </section>
    );
  }
  return (
    <section className="panel table-wrap" aria-label="Readings table">
      <table data-window-from={window.from} data-window-to={window.to}>
        <caption>Readings {windowLabel(window)}</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Observed</th>
            <th scope="col">Value ({unit})</th>
            <th scope="col">Received</th>
          </tr>
        </thead>
        <tbody>
          {readings.map((r) => (
            <tr key={r.sequence}>
              <td>{r.sequence}</td>
              <td>{formatUtc(r.observedAt)}</td>
              <td data-testid="reading-value">{formatValue(r.value)}</td>
              <td>{formatUtc(r.receivedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
