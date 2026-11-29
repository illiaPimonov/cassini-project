"use client";

import { useState, type FormEvent } from "react";
import { createZone } from "@/lib/api";
import { KIND_LABELS } from "@/lib/format";
import { ZONE_KINDS, type BboxTuple, type ZoneFeature, type ZoneKind } from "@/lib/types";
import { Loader2, Plus, SquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorAlert } from "./Feedback";
import { Field } from "./Field";

interface Props {
  bbox: BboxTuple;
  onCreated: (zone: ZoneFeature) => void;
  onCancel: () => void;
}

const nowUtcMinute = () => new Date().toISOString().slice(0, 16);

/** "2026-03-01T10:30" (entered as UTC) -> "2026-03-01T10:30:00Z" */
const toUtcIso = (local: string) => (local.length === 16 ? `${local}:00Z` : `${local}Z`);

export function CreateZoneForm({ bbox, onCreated, onCancel }: Props) {
  const [kind, setKind] = useState<ZoneKind>("snow");
  const [observedAt, setObservedAt] = useState(nowUtcMinute);
  const [hypothesis, setHypothesis] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (hypothesis.trim() === "") return setError("Hypothesis is required.");
    if (observedAt === "") return setError("Observed at is required.");
    setSaving(true);
    setError(null);
    try {
      onCreated(await createZone({ bbox, kind, observedAt: toUtcIso(observedAt), hypothesis: hypothesis.trim() }));
    } catch (err) {
      setError(`Could not save: ${err instanceof Error ? err.message : "Unexpected error."}`);
    } finally {
      setSaving(false);
    }
  }

  const [w, s, east, n] = bbox;
  return (
    <Card asChild className="gap-3 p-4 shadow-xl shadow-black/20 ring-primary/30">
      <form aria-label="New zone" onSubmit={submit} noValidate>
        <header className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <SquarePlus aria-hidden="true" className="size-4 text-primary" />
            New zone
          </h2>
          <p className="font-mono text-xs text-muted-foreground">{`W ${w}, S ${s}, E ${east}, N ${n}`}</p>
        </header>
        <Field label="Kind">
          <NativeSelect className="w-full" value={kind} onChange={(e) => setKind(e.target.value as ZoneKind)}>
            {ZONE_KINDS.map((k) => (
              <NativeSelectOption key={k} value={k}>
                {KIND_LABELS[k]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Observed at (UTC)">
          <Input type="datetime-local" value={observedAt} onChange={(e) => setObservedAt(e.target.value)} />
        </Field>
        <Field label="Hypothesis">
          <Textarea value={hypothesis} maxLength={2000} rows={3} onChange={(e) => setHypothesis(e.target.value)} />
        </Field>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        <div className="flex gap-2 pt-1">
          <Button type="submit" disabled={saving} className="flex-1">
            {saving ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />}
            {saving ? "Saving…" : "Create zone"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
