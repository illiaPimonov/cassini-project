import type { Metadata } from "next";
import { EventsExplorer } from "@/components/events/EventsExplorer";

export const metadata: Metadata = { title: "CASSINI events" };

export default function EventsPage() {
  return <EventsExplorer />;
}
