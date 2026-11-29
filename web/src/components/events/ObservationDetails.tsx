import { formatUtc } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { sectionTitle } from "../Field";
import { StatusBadge } from "../StatusBadge";
import {
  provenanceLabel,
  type AcousticFeatures,
  type AnalysisFeatures,
  type Impulse,
  type ObservationAnalysis,
  type ObservationDetail,
} from "@/lib/eventsApi";

const NA = "—";

const panel = "min-w-0 rounded-lg border border-border bg-background/30 p-3";
const DL = "grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm [&_dt]:text-muted-foreground [&_dd]:min-w-0 [&_dd]:break-words";
const show = (v: number | boolean | string | null | undefined, unit = "") =>
  v === null || v === undefined ? NA : `${typeof v === "boolean" ? (v ? "yes" : "no") : v}${unit}`;

/** Labels and units only where the decoder defines them; levels and shares are raw codes. */
const FEATURES: { key: keyof AcousticFeatures; label: string; unit?: string }[] = [
  { key: "impulseTypeName", label: "Impulse type" },
  { key: "clipping", label: "Clipping" },
  { key: "startLevel", label: "Start level (code)" },
  { key: "endLevel", label: "End level (code)" },
  { key: "peakLevel", label: "Peak level (code)" },
  { key: "peakOffsetMs", label: "Peak offset", unit: " ms" },
  { key: "widthLeftMs", label: "Width left", unit: " ms" },
  { key: "widthRightMs", label: "Width right", unit: " ms" },
  { key: "lowShare", label: "Low share (0–63)" },
  { key: "midShare", label: "Mid share (0–63)" },
  { key: "highShare", label: "High share (0–63)" },
  { key: "dualExtraCount", label: "Extra impulses (dual)" },
  { key: "periodicImpulseCount", label: "Impulse count (periodic)" },
  { key: "periodicMeanPeriodMs", label: "Mean period", unit: " ms" },
  { key: "periodicMeanPeakLevel", label: "Mean peak level (code)" },
  { key: "periodicMeanDurationMs", label: "Mean duration", unit: " ms" },
  { key: "periodicDominantFreqHz", label: "Dominant frequency", unit: " Hz" },
];

/** External analysis features: levels are uncalibrated codes, units only for times (ms) and frequencies (Hz). */
const ANALYSIS_FEATURES: { key: keyof AnalysisFeatures; label: string; unit?: string }[] = [
  { key: "peakContrast", label: "Peak contrast (level codes)" },
  { key: "peakPositionRatio", label: "Peak position (share of interval)" },
  { key: "widthAsymmetryMs", label: "Width asymmetry", unit: " ms" },
  { key: "impulseCount", label: "Impulse count" },
  { key: "maxImpulseLevel", label: "Max impulse level (code)" },
  { key: "meanImpulseLevel", label: "Mean impulse level (code)" },
  { key: "impulseTimeSpanMs", label: "Impulse time span", unit: " ms" },
  { key: "meanDominantFreqHz", label: "Mean dominant frequency", unit: " Hz" },
];

const round = (v: number | null) => (v === null ? null : Number(v.toFixed(3)));

function AnalysisSection({ analysis: a, decoderVersion }: { analysis: ObservationAnalysis | null; decoderVersion: string }) {
  return (
    <section aria-label="Analysis" className={panel}>
      <h3 className={sectionTitle}>Analysis</h3>
      {a === null ? (
        <p className="text-sm text-muted-foreground italic">No analysis</p>
      ) : (
        <div className="space-y-3">
          <dl className={DL}>
            <dt>Analyzer version</dt>
            <dd data-testid="analysis-version" className="font-mono text-xs">{a.analyzerVersion}</dd>
            <dt>Status</dt>
            <dd>
              <StatusBadge status={a.status} data-testid="analysis-status">
                {a.status}
                {a.status === "failed" && a.errorCode ? `: ${a.errorCode}` : ""}
              </StatusBadge>
            </dd>
          </dl>
          {a.status === "stale" && (
            <p className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-xs text-amber-200">
              Computed from an older decoding ({a.decoderVersion}); the current decoding is {decoderVersion}.
            </p>
          )}
          {a.features && (
            <dl className={DL}>
              {ANALYSIS_FEATURES.map((f) => (
                <div key={f.key} className="dl-row contents">
                  <dt>{f.label}</dt>
                  <dd data-testid={`analysis-${f.key}`} className="tabular-nums">{show(round(a.features![f.key]), f.unit)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </section>
  );
}

/** Single impulses carry a duration; dual ones only an upper bound, where null means more than 1024 ms. */
function duration(i: Impulse) {
  if (i.durationMs !== null) return `${i.durationMs} ms`;
  return i.durationMaxMs !== null ? `≤ ${i.durationMaxMs} ms` : "> 1024 ms";
}

export function ProvenanceBadge({ simulated }: { simulated: boolean }) {
  const label = provenanceLabel(simulated);
  return (
    <Badge
      variant="outline"
      className={cn(
        `badge badge-${label}`,
        simulated ? "border-violet-400/30 bg-violet-400/10 text-violet-300" : "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
      )}
    >
      {label}
    </Badge>
  );
}

export function ObservationDetails({ observation: o }: { observation: ObservationDetail }) {
  const raw = o.rawMessage;
  return (
    <div className="observation @container space-y-3" data-observation-id={o.id}>
      <div className="grid gap-3 @2xl:grid-cols-2">
        <section aria-label="Origin" className={panel}>
          <h3 className={cn(sectionTitle, "flex items-center gap-2 [&_[data-slot=badge]]:tracking-normal [&_[data-slot=badge]]:normal-case")}>
            Origin <ProvenanceBadge simulated={raw.simulated} />
          </h3>
          <dl className={DL}>
            <dt>Source</dt>
            <dd>{raw.sourceSystem}</dd>
            <dt>Device / asset</dt>
            <dd>
              {raw.deviceExternalId} / {raw.asset}
            </dd>
            <dt>Format</dt>
            <dd>{raw.payloadFormat}</dd>
            <dt>Decode status</dt>
            <dd>
              {raw.decodeStatus}
              {raw.decodeError ? `: ${raw.decodeError}` : ""}
            </dd>
            <dt>Decoder</dt>
            <dd className="font-mono text-xs">{raw.decoderVersion ?? NA}</dd>
            <dt>Platform time</dt>
            <dd className="tabular-nums">{formatUtc(raw.platformAt)}</dd>
            <dt>Raw message</dt>
            <dd className="mono font-mono text-xs break-all text-primary/90">{raw.id}</dd>
          </dl>
        </section>

        <section aria-label="Measurement" className={panel}>
          <h3 className={sectionTitle}>Measurement</h3>
          <dl className={DL}>
            <dt>Sensor</dt>
            <dd>{o.sensorTypeName}</dd>
            <dt>Interval</dt>
            <dd data-testid="interval" className="tabular-nums">
              {formatUtc(o.interval.startAt)} – {formatUtc(o.interval.endAt)} ({o.interval.seconds} s)
            </dd>
            {o.warnings.length > 0 && (
              <>
                <dt>Warnings</dt>
                <dd className="text-amber-300">{o.warnings.join("; ")}</dd>
              </>
            )}
          </dl>
        </section>

        <section aria-label="Acoustic features" className={panel}>
          <h3 className={sectionTitle}>Acoustic features</h3>
          {o.acoustic ? (
            <dl className={DL}>
              {FEATURES.map((f) => (
                <div key={f.key} className="dl-row contents">
                  <dt>{f.label}</dt>
                  <dd data-testid={`feature-${f.key}`} className="tabular-nums">{show(o.acoustic![f.key], f.unit)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground italic">No acoustic features in this payload.</p>
          )}
        </section>

        <AnalysisSection analysis={o.analysis ?? null} decoderVersion={o.decoderVersion} />
      </div>

      {o.impulses.length > 0 && (
        <div className={cn(panel, "p-0")}>
          <Table aria-label="Impulses" className="impulses tabular-nums">
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-right">#</TableHead>
                <TableHead className="text-right">Peak offset, ms</TableHead>
                <TableHead className="text-right">Peak time</TableHead>
                <TableHead className="text-right">Peak level (code)</TableHead>
                <TableHead className="text-right">Duration</TableHead>
                <TableHead className="text-right">Dominant frequency</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {o.impulses.map((i) => (
                <TableRow key={i.seq}>
                  <TableCell className="text-right text-muted-foreground">{i.seq}</TableCell>
                  <TableCell className="text-right">{i.peakOffsetMs}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{new Date(i.peakAt).toISOString().slice(11, 23)}</TableCell>
                  <TableCell className="text-right">{i.peakLevel}</TableCell>
                  <TableCell className="text-right">{duration(i)}</TableCell>
                  <TableCell className="text-right">{show(i.dominantFreqHz, " Hz")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
