"use client";

import { useEffect, useState } from "react";
import { getZoneObservations, type ZoneObservation } from "@/lib/api";
import { getObservation, type ObservationDetail } from "@/lib/eventsApi";
import { formatUtc } from "@/lib/format";
import { ObservationDetails } from "./events/ObservationDetails";

type ObservationState =
  | { status: "loading" }
  | { status: "loaded"; rows: ZoneObservation[] }
  | { status: "error"; message: string };

function SelectedObservation({ id }: { id: string }) {
  const [observation, setObservation] = useState<ObservationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getObservation(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setObservation(result);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Неизвестная ошибка.");
        }
      });
    return () => controller.abort();
  }, [id]);

  return (
    <section aria-label="Подробности наблюдения" className="zone-observation-details">
      {!observation && !error && <p role="status">Загрузка подробностей…</p>}
      {error && <p role="alert" className="error">Не удалось загрузить подробности. {error}</p>}
      {observation && <ObservationDetails observation={observation} />}
    </section>
  );
}

export function ZoneObservations({ zoneId }: { zoneId: string }) {
  const [state, setState] = useState<ObservationState>({ status: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = state.status === "loaded" ? selectedId ?? state.rows[0]?.id : undefined;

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
          <ul className="observation-list">
            {state.rows.map((row) => (
              <li key={row.id}>
                <button type="button" aria-pressed={activeId === row.id} onClick={() => setSelectedId(row.id)}>
                  <strong>{row.soundType}</strong>
                  {row.simulated && <span className="badge">Симуляция</span>}
                  <span className="observation-meta muted">
                    <time dateTime={row.observedAt}>{formatUtc(row.observedAt)}</time> · {row.sourceSystem}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {activeId && <SelectedObservation key={activeId} id={activeId} />}
    </section>
  );
}
