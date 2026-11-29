"use client";

import dynamic from "next/dynamic";

/** Leaflet needs `window`, so the mini-map is rendered on the client only. */
export const ZoneMiniMapLazy = dynamic(() => import("./ZoneMiniMap").then((m) => m.ZoneMiniMap), {
  ssr: false,
  loading: () => <div className="mini-map h-64 w-full animate-pulse rounded-lg bg-muted/30" />,
});
