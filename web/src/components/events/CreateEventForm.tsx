"use client";

import { useState, type FormEvent } from "react";
import type { NewEvent } from "@/lib/eventsApi";

interface Props {
  zones: { id: string; label: string }[];
  onCreate: (event: NewEvent) => Promise<void>;
}

/** "2026-11-28T10:00" (datetime-local, read as UTC) -> "2026-11-28T10:00:00Z" */
const toUtcIso = (local: string) => `${local}:00Z`;
const nowInput = () => new Date().toISOString().slice(0, 16);

export function CreateEventForm({ zones, onCreate }: Props) {
  const [title, setTitle] = useState("");
  const [occurredAt, setOccurredAt] = useState(nowInput);
  const [zoneId, setZoneId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onCreate({ title, occurredAt: toUtcIso(occurredAt), zoneId: zoneId || null, note });
      setTitle("");
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the event.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card create-event" onSubmit={submit} aria-label="New test event">
      <h2>New test event</h2>
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
      </label>
      <label>
        Occurred at (UTC)
        <input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
      </label>
      <label>
        Zone
        <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
          <option value="">No zone</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {z.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </label>
      <button type="submit" disabled={busy}>
        Create event
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}
