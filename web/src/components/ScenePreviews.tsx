import type { ZoneProvenanceInfo } from "@/lib/types";
import { SIMULATION_NOTE } from "@/lib/format";
import { sectionTitle } from "./Field";

const day = (iso: string | undefined) => iso?.slice(0, 10) ?? "";

/**
 * True-colour previews of the frame before and after the change. With labels (default) also the simulation note and
 * the Copernicus attribution; the zone card shows those once in its provenance section instead.
 */
export function ScenePreviews({ provenance: p, withLabels = true }: { provenance: ZoneProvenanceInfo; withLabels?: boolean }) {
  if (!p.previews) return null;
  const scene = p.sourceSceneId ?? p.sceneIds[0];
  const year = p.dates.at(-1)?.slice(0, 4);
  const attribution = p.attribution ?? `Contains modified Copernicus Sentinel data ${year}`;
  const images = [
    { role: "Before", src: p.previews.before, alt: `Before: Copernicus Sentinel-2 ${scene}, ${day(p.dates[0])}` },
    {
      role: p.synthetic ? "After (simulated)" : "After",
      src: p.previews.after,
      alt: p.synthetic ? "After: simulated change on the same frame" : `After: Copernicus Sentinel-2 ${p.sceneIds.at(-1)}, ${day(p.dates.at(-1))}`,
    },
  ];
  return (
    <section aria-label="Before and after" className="scene-previews space-y-2">
      <h3 className={sectionTitle}>Before and after</h3>
      <div className="grid grid-cols-2 gap-2">
        {images.map((img) => (
          <figure key={img.role} className="space-y-1">
            {/* Static demo files from /public; next/image would add nothing here. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={img.src}
              alt={img.alt}
              width={512}
              height={512}
              loading="lazy"
              className="aspect-square w-full rounded-md object-cover ring-1 ring-border"
            />
            <figcaption className="text-[0.7rem] text-muted-foreground">{img.role}</figcaption>
          </figure>
        ))}
      </div>
      {withLabels && p.synthetic && <p className="text-xs text-amber-200">{SIMULATION_NOTE}</p>}
      {withLabels && (
        <p className="text-xs text-muted-foreground italic" data-testid="preview-attribution">
          {attribution}
        </p>
      )}
    </section>
  );
}
