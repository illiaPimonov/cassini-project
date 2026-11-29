"use client";

import { useEffect, useState } from "react";
import { getZoneObservations, type ZoneObservation } from "@/lib/api";
import { formatUtc } from "@/lib/format";

type ObservationState =
  | { status: "loading" }
  | { status: "loaded"; rows: ZoneObservation[] }
  | { status: "error"; message: string };

export function ZoneObservations({ zoneId }: { zoneId: string }) {
  const [state, setState] = useState<ObservationState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    getZoneObservations(zoneId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setState({ status: "loaded", rows });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            status: "error",
            message: error instanceof Error ? error.message : "Неизвестная ошибка.",
          });
        }
      });
    return () => controller.abort();
  }, [zoneId]);

  return (
    <section aria-label="Звуковые наблюдения">
      <h3>Звуковые наблюдения</h3>
      {state.status === "loading" && <p role="status">Загрузка наблюдений…</p>}
      {state.status === "error" && <p role="alert" className="error">Не удалось загрузить наблюдения. {state.message}</p>}
      {state.status === "loaded" && (
        state.rows.length === 0 ? <p className="muted">Нет звуковых наблюдений.</p> : (
          <ul className="history">
            {state.rows.map((row) => (
              <li key={row.id}>
                <strong>{row.soundType}</strong>{" "}
                {row.simulated && <span className="badge">Симуляция</span>}
                <br />
                <time dateTime={row.observedAt}>{formatUtc(row.observedAt)}</time> · {row.sourceSystem}
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
