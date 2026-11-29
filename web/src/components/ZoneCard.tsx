"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getZone, submitReview, VersionConflictError } from "@/lib/api";
import { formatUtc, KIND_LABELS } from "@/lib/format";
import { DECISIONS, type Decision, type ZoneDetail } from "@/lib/types";

import { ZoneEvents } from "./ZoneEvents";
import { ZoneObservations } from "./ZoneObservations";
import { ZoneProvenance } from "./ZoneProvenance";

type Notice = { kind: "error" | "success"; text: string } | null;

interface Props {
  zoneId: string;
  /** Called whenever the zone changed on the server (saved here or by someone else). */
  onChanged: (zone: ZoneDetail) => void;
  onClose: () => void;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Unexpected error.");

export function ZoneCard({ zoneId, onChanged, onClose }: Props) {
  const [zone, setZone] = useState<ZoneDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>("confirmed");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    const controller = new AbortController();
    setZone(null);
    setLoadError(null);
    setNotice(null);
    setNote("");
    getZone(zoneId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setZone(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setLoadError(errorText(e));
      });
    return () => controller.abort();
  }, [zoneId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!zone) return;
    setSaving(true);
    setNotice(null);
    try {
      const updated = await submitReview(zone.id, {
        decision,
        note: note.trim() === "" ? null : note.trim(),
        expectedVersion: zone.properties.version,
      });
      setZone(updated);
      setNote("");
      setNotice({ kind: "success", text: "Decision saved." });
      onChanged(updated);
    } catch (err) {
      if (err instanceof VersionConflictError) {
        setNotice({
          kind: "error",
          text: "This zone was changed by another review. The card has been reloaded; check the latest state and submit again.",
        });
        try {
          const reloaded = await getZone(zone.id);
          setZone(reloaded);
          onChanged(reloaded);
        } catch (reloadErr) {
          setNotice({ kind: "error", text: `Conflict, and the card could not be reloaded: ${errorText(reloadErr)}` });
        }
      } else {
        setNotice({ kind: "error", text: `Could not save: ${errorText(err)}` });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" aria-label="Zone card">
      <button type="button" className="close" onClick={onClose} aria-label="Close card">
        ×
      </button>
      {loadError && (
        <p role="alert" className="error">
          {loadError}
        </p>
      )}
      {!zone && !loadError && <p>Loading zone…</p>}
      {zone && (
        <>
          <h2>
            {KIND_LABELS[zone.properties.kind]} {zone.properties.isDemo && <span className="badge">Demo</span>}
          </h2>
          <p className="hypothesis">{zone.properties.hypothesis}</p>
          <dl>
            <dt>Observed</dt>
            <dd>{formatUtc(zone.properties.observedAt)}</dd>
            <dt>Status</dt>
            <dd>
              <span className={`status status-${zone.properties.status}`} data-testid="zone-status">
                {zone.properties.status}
              </span>
            </dd>
            <dt>Version</dt>
            <dd data-testid="zone-version">{zone.properties.version}</dd>
          </dl>

          {zone.properties.provenance && <ZoneProvenance provenance={zone.properties.provenance} />}

          <ZoneEvents key={`events-${zone.id}`} zoneId={zone.id} />

          <ZoneObservations key={zone.id} zoneId={zone.id} />

          <form onSubmit={save} aria-label="Review">
            <label>
              Decision
              <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)}>
                {DECISIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Note
              <textarea value={note} maxLength={2000} rows={2} onChange={(e) => setNote(e.target.value)} />
            </label>
            <button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save decision"}
            </button>
          </form>

          {notice && (
            <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind}>
              {notice.text}
            </p>
          )}

          <h3>Review history</h3>
          {zone.properties.reviews.length === 0 ? (
            <p className="muted">No reviews yet.</p>
          ) : (
            <ol aria-label="Review history" className="history">
              {zone.properties.reviews.map((r) => (
                <li key={r.id}>
                  <strong>v{r.zoneVersion}</strong> · {r.decision} · {formatUtc(r.reviewedAt)}
                  {r.note && <> · {r.note}</>}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
