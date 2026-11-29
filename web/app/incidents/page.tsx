import type { Metadata } from "next";
import { EventsExplorer } from "@/components/events/EventsExplorer";

export const metadata: Metadata = { title: "CASSINI incidents" };

export default function IncidentsPage() {
  return <EventsExplorer />;
}
