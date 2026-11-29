"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Map as MapIcon, Orbit, Siren } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

// /telemetry (humidity test sensor) stays reachable by URL but is hidden from the demo navigation.
const TABS = [
  { href: "/", label: "Map", icon: MapIcon },
  { href: "/incidents", label: "Incidents", icon: Siren },
];

export function TabNav() {
  const pathname = usePathname();
  return (
    <nav
      className="sticky top-0 z-[1100] flex h-14 items-center gap-2 border-b border-border bg-background/80 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-background/60 sm:gap-4 sm:px-6"
      aria-label="Sections"
    >
      <span className="mr-1 flex items-center gap-2.5 sm:mr-4">
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30 shadow-[0_0_24px_-4px_var(--primary)]"
        >
          <Orbit className="size-4.5" />
        </span>
        <span className="hidden text-sm font-semibold tracking-[0.22em] text-foreground sm:inline">CASSINI</span>
      </span>
      <div className="flex items-center gap-1 rounded-xl bg-muted/40 p-1 ring-1 ring-border">
        {TABS.map((t) => {
          const current = pathname === t.href || (t.href !== "/" && pathname.startsWith(`${t.href}/`));
          const Icon = t.icon;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm sm:px-3 font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                current && "bg-background text-primary shadow-sm ring-1 ring-primary/25",
              )}
            >
              <Icon aria-hidden="true" className="hidden size-4 sm:block" />
              {t.label}
            </Link>
          );
        })}
      </div>
      <Badge
        variant="outline"
        className="ml-auto shrink-0 gap-1.5 border-amber-400/30 bg-amber-400/10 text-amber-200"
      >
        <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-amber-400" />
        Demo<span className="hidden md:inline"> · synthetic data</span>
      </Badge>
    </nav>
  );
}
