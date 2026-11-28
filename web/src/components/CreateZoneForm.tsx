"use client";

import { useState, type FormEvent } from "react";
import { createZone } from "@/lib/api";
import { KIND_LABELS } from "@/lib/format";
import { ZONE_KINDS, type BboxTuple, type ZoneFeature, type ZoneKind } from "@/lib/types";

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
    <form className="card" aria-label="New zone" onSubmit={submit} noValidate>
      <h2>New zone</h2>
      <p className="muted">{`W ${w}, S ${s}, E ${east}, N ${n}`}</p>
      <label>
        Kind
        <select value={kind} onChange={(e) => setKind(e.target.value as ZoneKind)}>
          {ZONE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Observed at (UTC)
        <input type="datetime-local" value={observedAt} onChange={(e) => setObservedAt(e.target.value)} />
      </label>
      <label>
        Hypothesis
        <textarea value={hypothesis} maxLength={2000} rows={3} onChange={(e) => setHypothesis(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Create zone"}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
