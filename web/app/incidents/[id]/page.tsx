import type { Metadata } from "next";
import { EventPageView } from "@/components/events/EventPageView";

export const metadata: Metadata = { title: "CASSINI incident" };

export default async function IncidentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EventPageView id={id} />;
}
