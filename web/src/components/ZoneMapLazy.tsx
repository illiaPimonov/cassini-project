"use client";

import dynamic from "next/dynamic";
import { Globe2 } from "lucide-react";

/** Leaflet needs `window`, so the map is rendered on the client only. */
export const ZoneMapLazy = dynamic(() => import("./ZoneMap").then((m) => m.ZoneMap), {
  ssr: false,
  loading: () => (
    <div className="map map-loading grid h-full w-full animate-pulse place-items-center bg-muted/30 text-sm text-muted-foreground">
      <span className="flex items-center gap-2">
        <Globe2 aria-hidden="true" className="size-5 text-primary/70" />
        Loading map…
      </span>
    </div>
  ),
});
