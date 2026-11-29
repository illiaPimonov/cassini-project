import { ZonesExplorer } from "@/components/ZonesExplorer";

export const dynamic = "force-dynamic";

export default function Home() {
  return <ZonesExplorer acousticDemo={process.env.CASSINI_ACOUSTIC_DEMO === "1"} />;
}
