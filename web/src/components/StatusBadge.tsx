import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/** One tone per zone status, review decision and analysis status. Unknown values fall back to neutral. */
const TONES: Record<string, string> = {
  pending: "border-sky-400/30 bg-sky-400/10 text-sky-300",
  confirmed: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  ok: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  rejected: "border-rose-400/30 bg-rose-400/10 text-rose-300",
  failed: "border-rose-400/30 bg-rose-400/10 text-rose-300",
  inconclusive: "border-amber-400/30 bg-amber-400/10 text-amber-300",
  stale: "border-amber-400/30 bg-amber-400/10 text-amber-300",
};

const DOT: Record<string, string> = {
  pending: "bg-sky-400",
  confirmed: "bg-emerald-400",
  ok: "bg-emerald-400",
  rejected: "bg-rose-400",
  failed: "bg-rose-400",
  inconclusive: "bg-amber-400",
  stale: "bg-amber-400",
};

/** Colored status pill. The visible text is exactly `children` (tests read it). */
export function StatusBadge({
  status,
  className,
  children,
  ...props
}: { status: string } & ComponentProps<typeof Badge>) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", TONES[status] ?? "text-muted-foreground", className)} {...props}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", DOT[status] ?? "bg-muted-foreground")} />
      {children ?? status}
    </Badge>
  );
}

/** Small "Demo" / "Симуляция" style marker. */
export function DemoBadge({ className, ...props }: ComponentProps<typeof Badge>) {
  return (
    <Badge
      variant="outline"
      className={cn("border-violet-400/30 bg-violet-400/10 text-[0.65rem] tracking-wide text-violet-300 uppercase", className)}
      {...props}
    />
  );
}
