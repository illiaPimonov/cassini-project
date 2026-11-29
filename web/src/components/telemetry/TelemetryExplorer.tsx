"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatUtc } from "@/lib/format";
import { createLatestRequest } from "@/lib/latestRequest";
import { fetchReadings, listDevices, listSessions, type Device, type Reading, type Session } from "@/lib/telemetryApi";
import { defaultWindow, filterWindow, fromInputValue, toInputValue, validateWindow, type Window } from "@/lib/timeWindow";
import { AggregatesPanel } from "./AggregatesPanel";
import { ReadingsChart } from "./ReadingsChart";
import { ReadingsTable } from "./ReadingsTable";
import { Activity, Gauge, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorAlert } from "../Feedback";
import { Field } from "../Field";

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
    <div className="telemetry mx-auto max-w-[1400px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <header className="toolbar space-y-1.5">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Activity aria-hidden="true" className="size-5 text-primary" />
          Telemetry
        </h1>
        <p className="text-sm text-muted-foreground">Test environmental sensor sessions. All readings are synthetic and unrelated to the map zones.</p>
      </header>

      {sessions === null && !error && <Skeleton aria-hidden="true" className="h-20 w-full rounded-xl" />}

      {sessions?.length === 0 && (
        <EmptyState icon={<Gauge />}>No sessions yet. Run the demo generator to create one.</EmptyState>
      )}

      {sessions && sessions.length > 0 && (
        <Card asChild className="controls grid items-end gap-3 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <form
            onSubmit={apply}
            aria-label="Selection"
          >
            <Field label="Session">
              <NativeSelect
                className="w-full"
                value={sessionId ?? ""}
                onChange={(e) => {
                  const s = sessions.find((x) => x.id === e.target.value);
                  if (s) selectSession(s);
                }}
              >
                {sessions.map((s) => {
                  const d = devices.find((x) => x.id === s.deviceId);
                  return (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {`${d?.label ?? s.deviceId} · ${formatUtc(s.startedAt)} – ${s.endedAt ? formatUtc(s.endedAt) : "open"} · ${s.readingCount} readings`}
                    </NativeSelectOption>
                  );
                })}
              </NativeSelect>
            </Field>
            <Field label="From (UTC)">
              <Input type="datetime-local" value={inputs.from} onChange={(e) => setInputs((i) => ({ ...i, from: e.target.value }))} />
            </Field>
            <Field label="To (UTC)">
              <Input type="datetime-local" value={inputs.to} onChange={(e) => setInputs((i) => ({ ...i, to: e.target.value }))} />
            </Field>
            <Button type="submit" className="md:min-w-28">
              <RefreshCw aria-hidden="true" />
              Apply
            </Button>
          </form>
        </Card>
      )}

      {error && <ErrorAlert>{error}</ErrorAlert>}

      {window && sessionId && !shown && !error && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Loading readings…</p>
          <div aria-hidden="true" className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      )}

      {window && shown && (
        <div className="views grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(280px,1fr)]">
          <ReadingsChart readings={shown} window={window} unit={unit} />
          <AggregatesPanel readings={shown} window={window} unit={unit} />
          <ReadingsTable readings={shown} window={window} unit={unit} />
        </div>
      )}
    </div>
  );
}
