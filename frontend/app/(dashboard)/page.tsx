"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Activity, ArrowDownCircle, ArrowUpCircle, Gauge, Plus, Radar, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import type { Incident, Monitor } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";
import {
  formatLatency,
  formatUptime,
  hostOf,
  intervalLabel,
  latencyTone,
  timeAgo,
  uptimeTone,
} from "@/lib/format";
import { PageHeader } from "@/components/PageHeader";
import { StatCard } from "@/components/StatCard";
import { StatusDot } from "@/components/StatusDot";
import { HealthBars } from "@/components/HealthBars";
import { MonitorFormModal } from "@/components/MonitorFormModal";
import { IncidentTable } from "@/components/IncidentTable";
import { ErrorState, Spinner } from "@/components/ErrorState";

function mean(values: (number | null)[]): number | null {
  const nums = values.filter((v): v is number => v != null);
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

export default function DashboardPage() {
  const router = useRouter();
  const monitors = usePolling(() => api<Monitor[]>("/api/monitors"), 15000);
  const incidents = usePolling(() => api<Incident[]>("/api/incidents?limit=6"), 30000);
  const [showAdd, setShowAdd] = useState(false);

  const list = monitors.data ?? [];
  const active = list.filter((m) => m.is_active);
  const upCount = active.filter((m) => m.status === "up").length;
  const downCount = active.filter((m) => m.status === "down").length;
  const avgLatency = mean(active.map((m) => m.avg_latency_24h));
  const avgUptime = mean(active.map((m) => m.uptime_24h));

  return (
    <>
      <PageHeader
        title="Monitors"
        subtitle="Live health of every endpoint you watch. Auto-refreshes every 15 seconds."
        actions={
          <>
            <button
              className="btn-secondary"
              onClick={() => {
                void monitors.refresh();
                void incidents.refresh();
              }}
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            <button className="btn-primary" onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> Add monitor
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Operational" value={`${upCount}/${active.length}`} icon={ArrowUpCircle} tone="text-emerald-400" hint="active monitors up" />
        <StatCard
          label="Down"
          value={String(downCount)}
          icon={ArrowDownCircle}
          tone={downCount ? "text-rose-400" : "text-zinc-100"}
          hint={downCount ? "needs attention" : "all clear"}
        />
        <StatCard label="Avg latency" value={formatLatency(avgLatency)} icon={Gauge} tone={latencyTone(avgLatency)} hint="last 24 hours" />
        <StatCard label="Uptime" value={formatUptime(avgUptime)} icon={Activity} tone={uptimeTone(avgUptime)} hint="avg, last 24 hours" />
      </div>

      <div className="card mt-6 overflow-hidden">
        {monitors.loading && !monitors.data ? (
          <Spinner />
        ) : monitors.error && !monitors.data ? (
          <div className="p-4">
            <ErrorState error={monitors.error} onRetry={monitors.refresh} />
          </div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center gap-3 p-12 text-center">
            <Radar className="h-10 w-10 text-emerald-500/60" />
            <div className="text-base font-medium text-zinc-200">No monitors yet</div>
            <p className="max-w-sm text-sm text-zinc-500">
              Add your website, API or server URL and PingPulse will check it around the clock.
            </p>
            <button className="btn-primary mt-2" onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> Add your first monitor
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-white/[0.06]">
                <tr>
                  <th className="th">Monitor</th>
                  <th className="th hidden md:table-cell">Last 30 checks</th>
                  <th className="th text-right">24h</th>
                  <th className="th text-right">7d</th>
                  <th className="th text-right">Latency</th>
                  <th className="th text-right">Checked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {list.map((m) => (
                  <tr
                    key={m.id}
                    className="cursor-pointer transition hover:bg-white/[0.025]"
                    onClick={() => router.push(`/monitors/${m.id}`)}
                  >
                    <td className="td">
                      <div className="flex items-center gap-3">
                        <StatusDot status={m.status} />
                        <div className="min-w-0">
                          <Link
                            href={`/monitors/${m.id}`}
                            className="block truncate font-medium text-zinc-100 hover:text-emerald-400"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {m.name}
                          </Link>
                          <div className="truncate font-mono text-xs text-zinc-500">
                            {hostOf(m.url)} · every {intervalLabel(m.interval_seconds)}
                            {!m.is_active && " · paused"}
                          </div>
                          {m.status === "down" && m.last_error && (
                            <div className="mt-0.5 truncate text-xs text-rose-400">{m.last_error}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="td hidden w-[260px] md:table-cell">
                      <HealthBars checks={m.recent_checks} height="h-6" />
                    </td>
                    <td className={`td text-right font-mono tabular-nums ${uptimeTone(m.uptime_24h)}`}>{formatUptime(m.uptime_24h)}</td>
                    <td className={`td text-right font-mono tabular-nums ${uptimeTone(m.uptime_7d)}`}>{formatUptime(m.uptime_7d)}</td>
                    <td className={`td text-right font-mono tabular-nums ${latencyTone(m.last_latency_ms)}`}>
                      {m.status === "down" ? "—" : formatLatency(m.last_latency_ms)}
                    </td>
                    <td className="td whitespace-nowrap text-right text-xs text-zinc-500">{timeAgo(m.last_checked_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card mt-6">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-200">Recent incidents</h2>
          <Link href="/incidents" className="text-xs text-zinc-500 hover:text-emerald-400">
            View all →
          </Link>
        </div>
        {incidents.data ? <IncidentTable incidents={incidents.data} /> : incidents.error ? null : <Spinner />}
      </div>

      <MonitorFormModal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        onSaved={(m) => {
          monitors.setData((prev) => [...(prev ?? []), m]);
          window.setTimeout(() => void monitors.refresh(), 6000);
        }}
      />
    </>
  );
}
