import type { ZoneProvenanceInfo } from "@/lib/types";

export const SIMULATION_NOTE = "Симулированное изменение на снимке Copernicus Sentinel-2";

const day = (iso: string) => iso.slice(0, 10);

/** Origin of a zone computed from satellite images, with the attribution Copernicus requires. */
export function ZoneProvenance({ provenance: p }: { provenance: ZoneProvenanceInfo }) {
  const year = p.dates.at(-1)?.slice(0, 4);
  const attribution = p.attribution ?? (year ? `Contains modified Copernicus Sentinel data ${year}` : null);
  return (
    <section aria-label="Image provenance" className="zone-provenance">
      <h3>Image provenance</h3>
      {p.synthetic && (
        <p className="warning" data-testid="simulation-note">
          {SIMULATION_NOTE}
        </p>
      )}
      <dl>
        <dt>Source</dt>
        <dd>{p.source}</dd>
        <dt>Scenes</dt>
        <dd>
          <ul className="scene-list">
            {p.sceneIds.map((id, i) => (
              <li key={id}>
                <code>{id}</code>
                {p.dates[i] && <span className="muted"> · {day(p.dates[i])}</span>}
              </li>
            ))}
          </ul>
        </dd>
        {p.crs && (
          <>
            <dt>Grid</dt>
            <dd>{p.crs}</dd>
          </>
        )}
        {p.method && (
          <>
            <dt>Method</dt>
            <dd>{p.method}</dd>
          </>
        )}
      </dl>
      {attribution && (
        <p className="muted attribution" data-testid="copernicus-attribution">
          {attribution}
        </p>
      )}
    </section>
  );
}
