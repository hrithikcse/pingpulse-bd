"use client";

import clsx from "clsx";
import { useParams } from "next/navigation";
import { Activity, AlertTriangle, CheckCircle2, CircleSlash, XCircle } from "lucide-react";
import { DemoNotice } from "@/components/DemoNotice";
import { api } from "@/lib/api";
import type { PublicStatus } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";
import { formatDateTime, formatUptime, timeAgo, uptimeTone } from "@/lib/format";
import { HealthBars } from "@/components/HealthBars";
import { StatusDot } from "@/components/StatusDot";
import { Spinner } from "@/components/ErrorState";

const OVERALL = {
  operational: {
    text: "All systems operational",
    icon: CheckCircle2,
    cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  partial_outage: {
    text: "Partial outage",
    icon: AlertTriangle,
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-200",
  },
  major_outage: {
    text: "Major outage",
    icon: XCircle,
    cls: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  },
  no_data: {
    text: "Waiting for first checks",
    icon: CircleSlash,
    cls: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
  },
} as const;

const STATUS_TEXT: Record<string, string> = {
  up: "Operational",
  down: "Down",
  pending: "Checking…",
  paused: "Paused",
};

export default function PublicStatusPage() {
  const { slug } = useParams<{ slug: string }>();
  const status = usePolling(() => api<PublicStatus>(`/api/public/status/${encodeURIComponent(slug)}`), 30000, slug);

  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-10 sm:py-16">
      <DemoNotice />
      {status.loading && !status.data ? (
        <Spinner />
      ) : status.error && !status.data ? (
        <div className="card p-10 text-center">
          <div className="text-lg font-semibold text-zinc-100">
            {status.error.status === 404 ? "Status page not found" : "Status temporarily unavailable"}
          </div>
          <p className="mt-2 text-sm text-zinc-500">
            {status.error.status === 404 ? "Check the link and try again." : status.error.message}
          </p>
        </div>
      ) : status.data ? (
        <>
          <header className="mb-8 text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">{status.data.title}</h1>
            {status.data.description && <p className="mt-2 text-zinc-500">{status.data.description}</p>}
          </header>

          {(() => {
            const o = OVERALL[status.data.overall];
            const Icon = o.icon;
            return (
              <div className={clsx("flex items-center gap-3 rounded-xl border px-5 py-4", o.cls)}>
                <Icon className="h-6 w-6 shrink-0" />
                <span className="text-base font-semibold">{o.text}</span>
                <span className="ml-auto text-xs opacity-70">Updated {timeAgo(status.data.generated_at)}</span>
              </div>
            );
          })()}

          {status.data.active_incidents.length > 0 && (
            <div className="card mt-6 border-rose-500/20 p-5">
              <h2 className="text-sm font-semibold text-rose-300">Active incidents</h2>
              <ul className="mt-3 space-y-3">
                {status.data.active_incidents.map((i, idx) => (
                  <li key={idx} className="text-sm">
                    <span className="font-medium text-zinc-200">{i.monitor_name}</span>
                    <span className="text-zinc-500"> — since {formatDateTime(i.started_at)}</span>
                    <div className="font-mono text-xs text-rose-300/80">{i.reason}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card mt-6 divide-y divide-white/[0.05]">
            {status.data.monitors.length === 0 && (
              <div className="p-8 text-center text-sm text-zinc-500">No services listed on this page yet.</div>
            )}
            {status.data.monitors.map((m) => (
              <div key={m.id} className="p-5">
                <div className="mb-3 flex items-center gap-3">
                  <StatusDot status={m.status} />
                  <span className="font-medium text-zinc-100">{m.name}</span>
                  <span
                    className={clsx(
                      "ml-auto text-sm",
                      m.status === "up" ? "text-emerald-400" : m.status === "down" ? "text-rose-400" : "text-zinc-500"
                    )}
                  >
                    {STATUS_TEXT[m.status] ?? m.status}
                  </span>
                </div>
                <HealthBars checks={m.recent_checks} height="h-8" />
                <div className="mt-2 flex justify-between text-xs text-zinc-600">
                  <span>30 checks ago</span>
                  <span>
                    <span className={uptimeTone(m.uptime_24h)}>{formatUptime(m.uptime_24h)}</span> uptime (24h) ·{" "}
                    <span className={uptimeTone(m.uptime_7d)}>{formatUptime(m.uptime_7d)}</span> (7d)
                  </span>
                  <span>Now</span>
                </div>
              </div>
            ))}
          </div>

          <footer className="mt-10 flex items-center justify-center gap-2 text-xs text-zinc-600">
            <Activity className="h-3.5 w-3.5 text-emerald-500/70" />
            Powered by <span className="font-medium text-zinc-400">PingPulse BD</span>
          </footer>
        </>
      ) : null}
    </div>
  );
}
