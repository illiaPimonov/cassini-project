import type { Metadata } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { TabNav } from "@/components/TabNav";
import { cn } from "@/lib/utils";

// Geist is bundled from the `geist` npm package (Latin and Cyrillic), so the build needs no network access.
const geist = localFont({
  src: "../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
  variable: "--font-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  variable: "--font-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "CASSINI demo map",
  description: "Synthetic demonstration zones of snow, water and vegetation change in Ukraine.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={cn("dark font-sans", geist.variable, geistMono.variable)}>
      <body>
        <TabNav />
        {children}
      </body>
    </html>
  );
}
