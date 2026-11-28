"use client";

import dynamic from "next/dynamic";

/** Leaflet needs `window`, so the map is rendered on the client only. */
export const ZoneMapLazy = dynamic(() => import("./ZoneMap").then((m) => m.ZoneMap), {
  ssr: false,
  loading: () => <div className="map map-loading">Loading map…</div>,
});
