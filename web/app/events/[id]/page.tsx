import { redirect } from "next/navigation";

/** Old address of an incident page. */
export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/incidents/${encodeURIComponent(id)}`);
}
