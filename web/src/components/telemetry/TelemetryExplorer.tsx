"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatUtc } from "@/lib/format";
import { createLatestRequest } from "@/lib/latestRequest";
import { fetchReadings, listDevices, listSessions, type Device, type Reading, type Session } from "@/lib/telemetryApi";
import { defaultWindow, filterWindow, fromInputValue, toInputValue, validateWindow, type Window } from "@/lib/timeWindow";
import { AggregatesPanel } from "./AggregatesPanel";
import { ReadingsChart } from "./ReadingsChart";
import { ReadingsTable } from "./ReadingsTable";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Unexpected error.");

export function TelemetryExplorer() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [inputs, setInputs] = useState({ from: "", to: "" });
  /** The one window used by the request, the chart, the table and the aggregates. */
  const [window, setWindow] = useState<Window | null>(null);
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(createLatestRequest());

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listDevices(controller.signal), listSessions(controller.signal)])
      .then(([d, s]) => {
        setDevices(d);
        setSessions(s);
        if (s.length > 0) selectSession(s[0]);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(`Could not load sessions: ${errorText(e)}`);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!sessionId || !window) return;
    setReadings(null);
    setError(null);
    latest.current
      .run((signal) => fetchReadings({ sessionId, window }, signal))
      .then((result) => {
        if (result.status === "ok") setReadings(result.value);
      })
      .catch((e) => setError(`Could not load readings: ${errorText(e)}`));
  }, [sessionId, window]);

  useEffect(() => {
    const request = latest.current;
    return () => request.abort();
  }, []);

  function selectSession(s: Session) {
    const w = defaultWindow(s);
    setSessionId(s.id);
    setInputs({ from: toInputValue(w.from), to: toInputValue(w.to) });
    setWindow(w);
  }

  function apply(e: FormEvent) {
    e.preventDefault();
    const w = { from: inputs.from && fromInputValue(inputs.from), to: inputs.to && fromInputValue(inputs.to) };
    const invalid = validateWindow(w);
    if (invalid) return setError(invalid);
    setWindow({ ...w }); // a new object refetches even when the bounds did not change
  }

  const session = sessions?.find((s) => s.id === sessionId);
  const device = devices.find((d) => d.id === session?.deviceId);
  const unit = device?.unit ?? "";
  // Defensive: whatever the server returns, every view shows exactly [from, to).
  const shown = useMemo(() => (readings && window ? filterWindow(readings, window) : null), [readings, window]);

  return (
    <div className="telemetry">
      <header className="toolbar">
        <h1>Telemetry</h1>
        <p className="muted">Test environmental sensor sessions. All readings are synthetic and unrelated to the map zones.</p>
      </header>

      {sessions?.length === 0 && <p className="muted">No sessions yet. Run the demo generator to create one.</p>}

      {sessions && sessions.length > 0 && (
        <form className="controls" onSubmit={apply} aria-label="Selection">
          <label>
            Session
            <select
              value={sessionId ?? ""}
              onChange={(e) => {
                const s = sessions.find((x) => x.id === e.target.value);
                if (s) selectSession(s);
              }}
            >
              {sessions.map((s) => {
                const d = devices.find((x) => x.id === s.deviceId);
                return (
                  <option key={s.id} value={s.id}>
                    {`${d?.label ?? s.deviceId} · ${formatUtc(s.startedAt)} – ${s.endedAt ? formatUtc(s.endedAt) : "open"} · ${s.readingCount} readings`}
                  </option>
                );
              })}
            </select>
          </label>
          <label>
            From (UTC)
            <input type="datetime-local" value={inputs.from} onChange={(e) => setInputs((i) => ({ ...i, from: e.target.value }))} />
          </label>
          <label>
            To (UTC)
            <input type="datetime-local" value={inputs.to} onChange={(e) => setInputs((i) => ({ ...i, to: e.target.value }))} />
          </label>
          <button type="submit">Apply</button>
        </form>
      )}

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {window && sessionId && !shown && !error && <p className="muted">Loading readings…</p>}

      {window && shown && (
        <div className="views">
          <ReadingsChart readings={shown} window={window} unit={unit} />
          <AggregatesPanel readings={shown} window={window} unit={unit} />
          <ReadingsTable readings={shown} window={window} unit={unit} />
        </div>
      )}
    </div>
  );
}
