import { redirect } from "next/navigation";

/** Old address of the Incidents tab. */
export default function EventsPage() {
  redirect("/incidents");
}
