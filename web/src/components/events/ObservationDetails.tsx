import { formatUtc } from "@/lib/format";
import {
  provenanceLabel,
  type AcousticFeatures,
  type AnalysisFeatures,
  type Impulse,
  type ObservationAnalysis,
  type ObservationDetail,
} from "@/lib/eventsApi";

const NA = "—";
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
    <section aria-label="Analysis">
      <h3>Analysis</h3>
      {a === null ? (
        <p className="muted">No analysis</p>
      ) : (
        <>
          <dl>
            <dt>Analyzer version</dt>
            <dd data-testid="analysis-version">{a.analyzerVersion}</dd>
            <dt>Status</dt>
            <dd data-testid="analysis-status">
              {a.status}
              {a.status === "failed" && a.errorCode ? `: ${a.errorCode}` : ""}
            </dd>
          </dl>
          {a.status === "stale" && (
            <p className="muted">
              Computed from an older decoding ({a.decoderVersion}); the current decoding is {decoderVersion}.
            </p>
          )}
          {a.features && (
            <dl>
              {ANALYSIS_FEATURES.map((f) => (
                <div key={f.key} className="dl-row">
                  <dt>{f.label}</dt>
                  <dd data-testid={`analysis-${f.key}`}>{show(round(a.features![f.key]), f.unit)}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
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
  return <span className={`badge badge-${label}`}>{label}</span>;
}

export function ObservationDetails({ observation: o }: { observation: ObservationDetail }) {
  const raw = o.rawMessage;
  return (
    <div className="observation" data-observation-id={o.id}>
      <section aria-label="Origin">
        <h3>
          Origin <ProvenanceBadge simulated={raw.simulated} />
        </h3>
        <dl>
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
          <dd>{raw.decoderVersion ?? NA}</dd>
          <dt>Platform time</dt>
          <dd>{formatUtc(raw.platformAt)}</dd>
          <dt>Raw message</dt>
          <dd className="mono">{raw.id}</dd>
        </dl>
      </section>

      <section aria-label="Measurement">
        <h3>Measurement</h3>
        <dl>
          <dt>Sensor</dt>
          <dd>{o.sensorTypeName}</dd>
          <dt>Interval</dt>
          <dd data-testid="interval">
            {formatUtc(o.interval.startAt)} – {formatUtc(o.interval.endAt)} ({o.interval.seconds} s)
          </dd>
          {o.warnings.length > 0 && (
            <>
              <dt>Warnings</dt>
              <dd>{o.warnings.join("; ")}</dd>
            </>
          )}
        </dl>
      </section>

      <section aria-label="Acoustic features">
        <h3>Acoustic features</h3>
        {o.acoustic ? (
          <dl>
            {FEATURES.map((f) => (
              <div key={f.key} className="dl-row">
                <dt>{f.label}</dt>
                <dd data-testid={`feature-${f.key}`}>{show(o.acoustic![f.key], f.unit)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="muted">No acoustic features in this payload.</p>
        )}
      </section>

      <AnalysisSection analysis={o.analysis ?? null} decoderVersion={o.decoderVersion} />

      {o.impulses.length > 0 && (
        <table aria-label="Impulses" className="impulses">
          <thead>
            <tr>
              <th>#</th>
              <th>Peak offset, ms</th>
              <th>Peak time</th>
              <th>Peak level (code)</th>
              <th>Duration</th>
              <th>Dominant frequency</th>
            </tr>
          </thead>
          <tbody>
            {o.impulses.map((i) => (
              <tr key={i.seq}>
                <td>{i.seq}</td>
                <td>{i.peakOffsetMs}</td>
                <td>{new Date(i.peakAt).toISOString().slice(11, 23)}</td>
                <td>{i.peakLevel}</td>
                <td>{duration(i)}</td>
                <td>{show(i.dominantFreqHz, " Hz")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
