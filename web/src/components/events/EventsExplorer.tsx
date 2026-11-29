"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchZones, VersionConflictError, WORLD_BBOX } from "@/lib/api";
import { formatUtc, KIND_LABELS } from "@/lib/format";
import type { ZoneKind } from "@/lib/types";
import { observationCount } from "../ZoneEvents";
import { createLatestRequest } from "@/lib/latestRequest";
import {
  createEvent,
  getObservation,
  linkObservation,
  listEvents,
  listObservations,
  NO_EVENT,
  type EventListItem,
  type NewEvent,
  type ObservationDetail,
  type ObservationFilter,
  type ObservationSummary,
} from "@/lib/eventsApi";
import { CreateEventForm } from "./CreateEventForm";
import { ObservationDetails } from "./ObservationDetails";
import { ObservationList } from "./ObservationList";
import { ChevronDown, Link2, MousePointerClick, Siren } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { EmptyState, ErrorAlert, SkeletonLines } from "../Feedback";
import { Field } from "../Field";

const FILTERS: Record<string, { label: string; filter: ObservationFilter }> = {
  all: { label: "All observations", filter: {} },
  unlinked: { label: `${NO_EVENT} only`, filter: { unlinked: true } },
  synthetic: { label: "Synthetic only", filter: { simulated: true } },
  real: { label: "Real only", filter: { simulated: false } },
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Unexpected error.");

export function EventsExplorer() {
  const [filterKey, setFilterKey] = useState("all");
  const [items, setItems] = useState<ObservationSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [events, setEvents] = useState<EventListItem[]>([]);
  const [zones, setZones] = useState<{ id: string; label: string }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ObservationDetail | null>(null);
  const [target, setTarget] = useState("");
  const [created, setCreated] = useState<{ id: string; title: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const latest = useRef(createLatestRequest());

  const eventTitles = useMemo(() => Object.fromEntries(events.map((e) => [e.id, e.title])), [events]);

  const reloadEvents = useCallback(() => listEvents().then(setEvents), []);

  useEffect(() => {
    const controller = new AbortController();
    listEvents(controller.signal)
      .then(setEvents)
      .catch((e) => !controller.signal.aborted && setLoadError(`Could not load incidents: ${errorText(e)}`));
    fetchZones({ bbox: WORLD_BBOX, sort: "newest" }, controller.signal)
      .then((c) =>
        setZones(c.features.map((z) => ({ id: z.id, label: `${KIND_LABELS[z.properties.kind]}${z.properties.isDemo ? " (demo)" : ""}` }))),
      )
      .catch(() => {}); // the zone is optional; the form still works without the list
    return () => controller.abort();
  }, []);

  const loadList = useCallback((key: string, cursor?: string) => {
    const base = FILTERS[key].filter;
    const filter = cursor ? { ...base, cursor } : base;
    setLoadError(null);
    return latest.current
      .run((signal) => listObservations(filter, signal))
      .then((r) => {
        if (r.status !== "ok") return;
        setItems((prev) => (cursor && prev ? [...prev, ...r.value.items] : r.value.items));
        setNextCursor(r.value.nextCursor);
      })
      .catch((e) => setLoadError(`Could not load observations: ${errorText(e)}`));
  }, []);

  useEffect(() => {
    loadList(filterKey);
  }, [filterKey, loadList]);

  useEffect(() => {
    const request = latest.current;
    return () => request.abort();
  }, []);

  async function open(id: string) {
    setSelectedId(id);
    setLinkError(null);
    try {
      setSelected(await getObservation(id));
    } catch (e) {
      setLinkError(`Could not load the observation: ${errorText(e)}`);
    }
  }

  async function linkSelected() {
    if (!selected || !target) return;
    setLinkError(null);
    try {
      await linkObservation(target, selected.id);
    } catch (e) {
      // 409: assigned to another incident meanwhile; show it and re-read the card.
      setLinkError(e instanceof VersionConflictError ? `Conflict: ${e.message}` : `Could not assign: ${errorText(e)}`);
    }
    setSelected(await getObservation(selected.id));
    await Promise.all([reloadEvents(), loadList(filterKey)]);
  }

  async function onCreate(event: NewEvent) {
    const card = await createEvent(event);
    setCreated({ id: card.id, title: card.title });
    setTarget(card.id);
    await reloadEvents();
  }

  return (
    <main className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">
      <header className="space-y-1.5">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Siren aria-hidden="true" className="size-5 text-primary" />
          Incidents and observations
        </h1>
        <p className="text-sm text-muted-foreground">
          A change zone found on satellite imagery is an incident; acoustic sensors are dispatched to it and their packets are
          assigned to the incident. All data is synthetic.
        </p>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
        <aside className="space-y-4">
          <Card size="sm" className="gap-2 px-3">
            <h2 className="text-sm font-semibold">Incidents</h2>
            {events.length === 0 ? (
              <EmptyState icon={<Siren />}>No incidents yet.</EmptyState>
            ) : (
              <ul aria-label="Incidents" className="incident-list space-y-1.5">
                {events.map((e) => (
                  <li
                    key={e.id}
                    data-incident-id={e.id}
                    className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 rounded-lg bg-card/60 px-3 py-2 text-sm ring-1 ring-border"
                  >
                    <Link href={`/incidents/${e.id}`} className="font-mono font-medium text-primary underline-offset-4 hover:underline">
                      {e.title}
                    </Link>
                    <span className="justify-self-end text-xs text-muted-foreground">{observationCount(e.observationCount)}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{formatUtc(e.occurredAt)}</span>
                    <span className="justify-self-end text-xs text-muted-foreground">
                      {e.zoneKind ? (KIND_LABELS[e.zoneKind as ZoneKind] ?? e.zoneKind) : "No zone"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <CreateEventForm zones={zones} onCreate={onCreate} />
          {created && (
            <p className="notice rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
              Incident created.{" "}
              <Link href={`/incidents/${created.id}`} className="font-medium text-primary underline underline-offset-4">
                Open {created.title}
              </Link>
            </p>
          )}
          <Card size="sm" className="gap-3 px-3">
            <Field label="Show">
              <NativeSelect className="w-full" value={filterKey} onChange={(e) => setFilterKey(e.target.value)}>
                {Object.entries(FILTERS).map(([key, f]) => (
                  <NativeSelectOption key={key} value={key}>
                    {f.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {loadError && <ErrorAlert>{loadError}</ErrorAlert>}
            {items === null && !loadError && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Loading…</p>
                <SkeletonLines lines={4} className="[&>*]:h-12 [&>*]:w-full" />
              </div>
            )}
            {items && <ObservationList items={items} eventTitles={eventTitles} selectedId={selectedId} onSelect={open} />}
            {nextCursor && (
              <Button type="button" variant="outline" className="w-full" onClick={() => loadList(filterKey, nextCursor)}>
                <ChevronDown aria-hidden="true" />
                Load more
              </Button>
            )}
          </Card>
        </aside>

        <section className="detail min-w-0" aria-label="Selected observation">
          {!selected && (
            <EmptyState icon={<MousePointerClick />} className="min-h-40 justify-center">
              Select an observation to see its packet and features.
            </EmptyState>
          )}
          {selected && (
            <Card className="gap-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">Observation</h2>
                  <p data-testid="observation-event" className="text-sm">
                    Incident:{" "}
                    {selected.eventId ? (
                      <Link href={`/incidents/${selected.eventId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                        {eventTitles[selected.eventId] ?? selected.eventId}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{NO_EVENT}</span>
                    )}
                  </p>
                </div>
                {!selected.eventId && (
                  <div className="link-control flex flex-wrap items-end gap-2">
                    <Field label="Incident" className="min-w-56">
                      <NativeSelect className="w-full" value={target} onChange={(e) => setTarget(e.target.value)}>
                        <NativeSelectOption value="">Choose an incident…</NativeSelectOption>
                        {events.map((e) => (
                          <NativeSelectOption key={e.id} value={e.id}>
                            {e.title}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Button type="button" onClick={linkSelected} disabled={!target}>
                      <Link2 aria-hidden="true" />
                      Assign to incident
                    </Button>
                  </div>
                )}
              </div>
              {linkError && <ErrorAlert>{linkError}</ErrorAlert>}
              <ObservationDetails observation={selected} />
            </Card>
          )}
        </section>
      </div>
    </main>
  );
}
