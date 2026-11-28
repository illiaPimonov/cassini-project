import type { Metadata } from "next";
import type { ReactNode } from "react";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { TabNav } from "@/components/TabNav";

export const metadata: Metadata = {
  title: "CASSINI demo map",
  description: "Synthetic demonstration zones of snow, water and vegetation change in Ukraine.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TabNav />
        {children}
      </body>
    </html>
  );
}
