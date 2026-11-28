"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchZones, VersionConflictError } from "@/lib/api";
import { toBboxParam } from "@/lib/bbox";
import { KIND_LABELS } from "@/lib/format";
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

const UKRAINE = { west: 22, south: 44, east: 40.5, north: 52.5 };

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
      .catch((e) => !controller.signal.aborted && setLoadError(`Could not load events: ${errorText(e)}`));
    fetchZones({ bbox: toBboxParam(UKRAINE), sort: "newest" }, controller.signal)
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
      // 409: linked to another event meanwhile; show it and re-read the card.
      setLinkError(e instanceof VersionConflictError ? `Conflict: ${e.message}` : `Could not link: ${errorText(e)}`);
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
    <main className="events-layout">
      <aside className="sidebar">
        <CreateEventForm zones={zones} onCreate={onCreate} />
        {created && (
          <p className="notice">
            Event created. <Link href={`/events/${created.id}`}>Open {created.title}</Link>
          </p>
        )}
        <label>
          Show
          <select value={filterKey} onChange={(e) => setFilterKey(e.target.value)}>
            {Object.entries(FILTERS).map(([key, f]) => (
              <option key={key} value={key}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        {loadError && (
          <p role="alert" className="error">
            {loadError}
          </p>
        )}
        {items === null && !loadError && <p className="muted">Loading…</p>}
        {items && <ObservationList items={items} eventTitles={eventTitles} selectedId={selectedId} onSelect={open} />}
        {nextCursor && (
          <button type="button" onClick={() => loadList(filterKey, nextCursor)}>
            Load more
          </button>
        )}
      </aside>

      <section className="detail" aria-label="Selected observation">
        {!selected && <p className="muted">Select an observation to see its packet and features.</p>}
        {selected && (
          <div className="card">
            <h2>Observation</h2>
            <p data-testid="observation-event">
              Event:{" "}
              {selected.eventId ? (
                <Link href={`/events/${selected.eventId}`}>{eventTitles[selected.eventId] ?? selected.eventId}</Link>
              ) : (
                <span className="muted">{NO_EVENT}</span>
              )}
            </p>
            {!selected.eventId && (
              <div className="link-control">
                <label>
                  Event
                  <select value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">Choose an event…</option>
                    {events.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={linkSelected} disabled={!target}>
                  Link to event
                </button>
              </div>
            )}
            {linkError && (
              <p role="alert" className="error">
                {linkError}
              </p>
            )}
            <ObservationDetails observation={selected} />
          </div>
        )}
      </section>
    </main>
  );
}
