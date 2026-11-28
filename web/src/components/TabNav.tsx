"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/", label: "Map" },
  { href: "/telemetry", label: "Telemetry" },
  { href: "/events", label: "Events" },
];

export function TabNav() {
  const pathname = usePathname();
  return (
    <nav className="tabs" aria-label="Sections">
      <span className="brand">CASSINI</span>
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={pathname === t.href || (t.href !== "/" && pathname.startsWith(`${t.href}/`)) ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
      <span className="muted demo-note">Demo · synthetic data</span>
    </nav>
  );
}
