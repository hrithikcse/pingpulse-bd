import type { Metadata } from "next";
import "./globals.css";
import { SoundAlertsProvider } from "@/components/SoundAlertsProvider";

export const metadata: Metadata = {
  title: "PingPulse BD — Uptime Monitoring",
  description: "Lightweight website, API & server uptime monitoring with instant Telegram alerts.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <SoundAlertsProvider />
        {children}
      </body>
    </html>
  );
}
