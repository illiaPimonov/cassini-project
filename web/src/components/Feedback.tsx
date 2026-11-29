import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";

/** Error message. Keeps `role="alert"` (one per message, as before the redesign). */
export function ErrorAlert({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Alert variant="destructive" role="alert" className={cn("border-destructive/30 bg-destructive/10", className)}>
      <CircleAlert aria-hidden="true" />
      <AlertDescription className="text-destructive/90">{children}</AlertDescription>
    </Alert>
  );
}

/** Success message with `role="status"`. */
export function SuccessAlert({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Alert role="status" className={cn("border-emerald-400/30 bg-emerald-400/10 text-emerald-300", className)}>
      <CircleCheck aria-hidden="true" />
      <AlertDescription className="text-emerald-200/90">{children}</AlertDescription>
    </Alert>
  );
}

/** Calm placeholder for empty lists. `children` is the only text, so getByText keeps matching it. */
export function EmptyState({ children, className, icon }: { children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-sm text-muted-foreground",
        className,
      )}
    >
      <span aria-hidden="true" className="text-muted-foreground/70 [&_svg]:size-4">
        {icon ?? <Inbox />}
      </span>
      <p className="m-0">{children}</p>
    </div>
  );
}

/** Decorative skeleton lines next to a loading message. Hidden from assistive tech and queries by role. */
export function SkeletonLines({ lines = 3, className }: { lines?: number; className?: string }) {
  const widths = ["w-full", "w-5/6", "w-2/3", "w-3/4", "w-1/2"];
  return (
    <div aria-hidden="true" className={cn("space-y-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-3", widths[i % widths.length])} />
      ))}
    </div>
  );
}
