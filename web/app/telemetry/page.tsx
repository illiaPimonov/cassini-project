import type { Metadata } from "next";
import { TelemetryExplorer } from "@/components/telemetry/TelemetryExplorer";

export const metadata: Metadata = { title: "CASSINI telemetry" };

export default function TelemetryPage() {
  return <TelemetryExplorer />;
}
