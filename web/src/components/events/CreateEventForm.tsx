"use client";

import { useState, type FormEvent } from "react";
import type { NewEvent } from "@/lib/eventsApi";
import { CalendarPlus, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ErrorAlert } from "../Feedback";
import { Field } from "../Field";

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
      setError(err instanceof Error ? err.message : "Could not create the incident.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card asChild className="create-event gap-3 p-4">
      <form onSubmit={submit} aria-label="New incident">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <CalendarPlus aria-hidden="true" className="size-4 text-primary" />
          New incident
        </h2>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <Field label="Occurred at (UTC)">
          <Input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
        </Field>
        <Field label="Zone">
          <NativeSelect className="w-full" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <NativeSelectOption value="">No zone</NativeSelectOption>
            {zones.map((z) => (
              <NativeSelectOption key={z.id} value={z.id}>
                {z.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
        </Field>
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />}
          Create incident
        </Button>
        {error && <ErrorAlert>{error}</ErrorAlert>}
      </form>
    </Card>
  );
}
