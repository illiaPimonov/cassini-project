import { ZonesExplorer } from "@/components/ZonesExplorer";

/** `/?zone=<id>` opens the map on that zone with its card. */
export default async function Home({ searchParams }: { searchParams: Promise<{ zone?: string | string[] }> }) {
  const { zone } = await searchParams;
  return <ZonesExplorer focusZoneId={typeof zone === "string" && zone ? zone : undefined} />;
}
