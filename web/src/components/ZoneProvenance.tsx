import type { ZoneProvenanceInfo } from "@/lib/types";
import { sectionTitle } from "./Field";
import { ScenePreviews } from "./ScenePreviews";

import { SIMULATION_NOTE } from "@/lib/format";

export { SIMULATION_NOTE };

const day = (iso: string) => iso.slice(0, 10);

/** Origin of a zone computed from satellite images, with the attribution Copernicus requires. */
export function ZoneProvenance({ provenance: p }: { provenance: ZoneProvenanceInfo }) {
  const year = p.dates.at(-1)?.slice(0, 4);
  const attribution = p.attribution ?? (year ? `Contains modified Copernicus Sentinel data ${year}` : null);
  return (
    <section aria-label="Image provenance" className="zone-provenance space-y-2">
      <h3 className={sectionTitle}>Image provenance</h3>
      {p.synthetic && (
        <p
          className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-xs text-amber-200"
          data-testid="simulation-note"
        >
          {SIMULATION_NOTE}
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Source</dt>
        <dd className="min-w-0">{p.source}</dd>
        <dt className="text-muted-foreground">Scenes</dt>
        <dd className="min-w-0">
          <ul className="scene-list space-y-1">
            {p.sceneIds.map((id, i) => (
              <li key={id} className="leading-snug">
                <code className="font-mono text-[0.7rem] break-all text-primary/90">{id}</code>
                {p.dates[i] && <span className="text-xs text-muted-foreground"> · {day(p.dates[i])}</span>}
              </li>
            ))}
          </ul>
        </dd>
        {p.crs && (
          <>
            <dt className="text-muted-foreground">Grid</dt>
            <dd className="min-w-0 font-mono text-xs">{p.crs}</dd>
          </>
        )}
        {p.method && (
          <>
            <dt className="text-muted-foreground">Method</dt>
            <dd className="min-w-0">{p.method}</dd>
          </>
        )}
      </dl>
      <ScenePreviews provenance={p} withLabels={false} />
      {attribution && (
        <p className="attribution text-xs text-muted-foreground italic" data-testid="copernicus-attribution">
          {attribution}
        </p>
      )}
    </section>
  );
}
