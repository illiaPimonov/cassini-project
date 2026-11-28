import type { ZoneKind, ZoneStatus } from "./types";

/** "2026-01-15T09:00:00+00:00" -> "2026-01-15 09:00 UTC" */
export function formatUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export const KIND_LABELS: Record<ZoneKind, string> = {
  snow: "Snow cover change",
  water: "Water surface change",
  vegetation: "Vegetation change",
};

export const STATUS_COLORS: Record<ZoneStatus, string> = {
  pending: "#2563eb",
  confirmed: "#16a34a",
  rejected: "#dc2626",
  inconclusive: "#d97706",
};
