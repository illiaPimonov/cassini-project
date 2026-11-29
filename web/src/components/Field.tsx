import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";

/**
 * Form field: the control sits inside its <label>, exactly like before the redesign,
 * so `getByLabelText("…")` keeps resolving to the same control.
 */
export function Field({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Label className={cn("flex-col items-stretch gap-1.5 text-xs font-medium text-muted-foreground", className)}>
      {label}
      {children}
    </Label>
  );
}

/** Small uppercase section heading used inside cards. */
export const sectionTitle = "mb-2 text-[0.7rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase";
