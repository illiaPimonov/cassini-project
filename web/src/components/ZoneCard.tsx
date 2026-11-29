"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getZone, submitReview, VersionConflictError } from "@/lib/api";
import { formatUtc, KIND_LABELS } from "@/lib/format";
import { DECISIONS, type Decision, type ZoneDetail } from "@/lib/types";

import { Check, History, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, ErrorAlert, SkeletonLines, SuccessAlert } from "./Feedback";
import { Field, sectionTitle } from "./Field";
import { KindIcon } from "./KindIcon";
import { DemoBadge, StatusBadge } from "./StatusBadge";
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
    <Card asChild className="relative gap-0 p-4 shadow-xl shadow-black/20 ring-primary/20">
      <section aria-label="Zone card">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-3 right-3 text-muted-foreground"
          onClick={onClose}
          aria-label="Close card"
        >
          <X aria-hidden="true" />
        </Button>
        {loadError && <ErrorAlert className="mr-8">{loadError}</ErrorAlert>}
        {!zone && !loadError && (
          <div className="space-y-3 pr-8">
            <p className="text-sm text-muted-foreground">Loading zone…</p>
            <SkeletonLines lines={4} />
          </div>
        )}
        {zone && (
          <div className="space-y-4">
            <header className="space-y-2 pr-8">
              <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold leading-snug">
                <span aria-hidden="true" className="grid size-7 place-items-center rounded-md bg-primary/15 text-primary">
                  <KindIcon kind={zone.properties.kind} />
                </span>
                {KIND_LABELS[zone.properties.kind]} {zone.properties.isDemo && <DemoBadge>Demo</DemoBadge>}
              </h2>
              <p className="text-sm leading-relaxed text-foreground/85">{zone.properties.hypothesis}</p>
            </header>
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 rounded-lg bg-muted/30 px-3 py-2.5 text-sm">
              <dt className="text-muted-foreground">Observed</dt>
              <dd className="tabular-nums">{formatUtc(zone.properties.observedAt)}</dd>
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <StatusBadge status={zone.properties.status} data-testid="zone-status">
                  {zone.properties.status}
                </StatusBadge>
              </dd>
              <dt className="text-muted-foreground">Version</dt>
              <dd className="font-mono text-xs" data-testid="zone-version">
                {zone.properties.version}
              </dd>
            </dl>

            {zone.properties.provenance && (
              <>
                <Separator />
                <ZoneProvenance provenance={zone.properties.provenance} />
              </>
            )}

            <Separator />
            <ZoneEvents key={`events-${zone.id}`} zoneId={zone.id} />

            <Separator />
            <ZoneObservations key={zone.id} zoneId={zone.id} />

            <Separator />
            <form onSubmit={save} aria-label="Review" className="space-y-3">
              <h3 className={sectionTitle}>Review</h3>
              <Field label="Decision">
                <NativeSelect className="w-full" value={decision} onChange={(e) => setDecision(e.target.value as Decision)}>
                  {DECISIONS.map((d) => (
                    <NativeSelectOption key={d} value={d}>
                      {d}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Note">
                <Textarea value={note} maxLength={2000} rows={2} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Button type="submit" disabled={saving} className="w-full">
                {saving ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Check aria-hidden="true" />}
                {saving ? "Saving…" : "Save decision"}
              </Button>
            </form>

            {notice &&
              (notice.kind === "error" ? <ErrorAlert>{notice.text}</ErrorAlert> : <SuccessAlert>{notice.text}</SuccessAlert>)}

            <Separator />
            <section className="space-y-2">
              <h3 className={sectionTitle}>Review history</h3>
              {zone.properties.reviews.length === 0 ? (
                <EmptyState icon={<History />}>No reviews yet.</EmptyState>
              ) : (
                <ol aria-label="Review history" className="relative space-y-3 border-l border-border pl-4 text-sm">
                  {zone.properties.reviews.map((r) => (
                    <li key={r.id} className="relative">
                      <span aria-hidden="true" className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-primary/70 ring-4 ring-card" />
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="font-mono text-xs">v{r.zoneVersion}</strong>
                        <StatusBadge status={r.decision}>{r.decision}</StatusBadge>
                        <span className="text-xs text-muted-foreground tabular-nums">{formatUtc(r.reviewedAt)}</span>
                      </span>
                      {r.note && <span className="mt-1 block text-foreground/85">{r.note}</span>}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </section>
    </Card>
  );
}
