import { Droplets, Snowflake, Sprout, Shapes } from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS = { snow: Snowflake, water: Droplets, vegetation: Sprout } as const;

/** Decorative icon for a zone kind (snow, water, vegetation). */
export function KindIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = ICONS[kind as keyof typeof ICONS] ?? Shapes;
  return <Icon aria-hidden="true" className={cn("size-4 shrink-0", className)} />;
}
