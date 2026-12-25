"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import clsx from "clsx";
import {
  ArrowLeft,
  ExternalLink,
  Gauge,
  Lock,
  Pause,
  Pencil,
  Play,
  ShieldCheck,
  Timer,
  Trash2,
  TrendingUp,
  Zap,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { CheckPoint, Incident, Monitor } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";
import {
  formatDateTime,
  formatLatency,
  formatUptime,
  intervalLabel,
  latencyTone,
  sslInfo,
  timeAgo,
  uptimeTone,
} from "@/lib/format";
import { StatusBadge } from "@/components/StatusDot";
import { StatCard } from "@/components/StatCard";
import { LatencyChart } from "@/components/LatencyChart";
import { IncidentTable } from "@/components/IncidentTable";
import { HealthBars } from "@/components/HealthBars";
import { MonitorFormModal } from "@/components/MonitorFormModal";
import { ErrorState, Spinner } from "@/components/ErrorState";

const RANGES = [
  { hours: 1, label: "1h" },
  { hours: 24, label: "24h" },
  { hours: 168, label: "7d" },
];

export default function MonitorDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const [hours, setHours] = useState(24);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const monitor = usePolling(() => api<Monitor>(`/api/monitors/${id}`), 15000, id);
  const checks = usePolling(() => api<CheckPoint[]>(`/api/monitors/${id}/checks?hours=${hours}`), 30000, `${id}-${hours}`);
  const incidents = usePolling(() => api<Incident[]>(`/api/monitors/${id}/incidents?limit=100`), 30000, id);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  if (monitor.loading && !monitor.data) return <Spinner />;
  if (monitor.error && !monitor.data) return <ErrorState error={monitor.error} onRetry={monitor.refresh} />;
  const m = monitor.data;
  if (!m) return null;

  const ssl = sslInfo(m.ssl_expires_at);
  const isHttp = /^https?:/i.test(m.url);
  const isHttps = m.url.toLowerCase().startsWith("https://");

  return (
    <>
      <Link href="/" className="mb-4 inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-200">
        <ArrowLeft className="h-4 w-4" /> All monitors
      </Link>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">{m.name}</h1>
            <StatusBadge status={m.status} />
          </div>
          {isHttp ? (
            <a
              href={m.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex max-w-full items-center gap-1.5 truncate font-mono text-sm text-zinc-500 hover:text-emerald-400"
            >
              <span className="truncate">{m.method} {m.url}</span> <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            </a>
          ) : (
            <div className="mt-1 truncate font-mono text-sm text-zinc-500">{m.url}</div>
          )}
          <div className="mt-1 text-xs text-zinc-600">
            Every {intervalLabel(m.interval_seconds)}{isHttp && ` · expects HTTP ${m.expected_status}`} · timeout {m.timeout_seconds}s · last check{" "}
            {timeAgo(m.last_checked_at)}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-secondary"
            disabled={!m.is_active || busy !== null}
            onClick={() =>
              run("check", async () => {
                const updated = await api<Monitor>(`/api/monitors/${m.id}/check`, { method: "POST" });
                monitor.setData(updated);
                void checks.refresh();
                void incidents.refresh();
              })
            }
          >
            <Zap className="h-4 w-4" /> {busy === "check" ? "Checking…" : "Check now"}
          </button>
          <button
            className="btn-secondary"
            disabled={busy !== null}
            onClick={() =>
              run("toggle", async () => {
                const updated = await api<Monitor>(`/api/monitors/${m.id}`, {
                  method: "PATCH",
                  body: JSON.stringify({ is_active: !m.is_active }),
                });
                monitor.setData(updated);
                void incidents.refresh();
              })
            }
          >
            {m.is_active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {m.is_active ? "Pause" : "Resume"}
          </button>
          <button className="btn-secondary" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" /> Edit
          </button>
          <button
            className="btn-danger"
            disabled={busy !== null}
            onClick={() => {
              if (!window.confirm(`Delete "${m.name}" and all its history? This cannot be undone.`)) return;
              void run("delete", async () => {
                await api(`/api/monitors/${m.id}`, { method: "DELETE" });
                router.push("/");
              });
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        </div>
      </div>

      {actionError && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{actionError}</div>
      )}

      {m.status === "down" && m.last_error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/[0.07] px-4 py-3 text-sm">
          <span className="font-medium text-rose-300">Current issue: </span>
          <span className="font-mono text-rose-200/90">{m.last_error}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Uptime 24h" value={formatUptime(m.uptime_24h)} icon={TrendingUp} tone={uptimeTone(m.uptime_24h)} />
        <StatCard label="Uptime 7d" value={formatUptime(m.uptime_7d)} icon={ShieldCheck} tone={uptimeTone(m.uptime_7d)} />
        <StatCard label="Avg latency" value={formatLatency(m.avg_latency_24h)} icon={Gauge} tone={latencyTone(m.avg_latency_24h)} hint="last 24h" />
        <StatCard
          label="Last response"
          value={m.last_status_code ? String(m.last_status_code) : "—"}
          icon={Timer}
          tone={m.last_status_code === m.expected_status ? "text-emerald-400" : m.last_status_code ? "text-rose-400" : "text-zinc-500"}
          hint={m.last_latency_ms != null ? formatLatency(m.last_latency_ms) : "no response"}
        />
        <StatCard
          label="SSL certificate"
          value={isHttps ? ssl.label : "No HTTPS"}
          icon={Lock}
          tone={isHttps ? ssl.tone : "text-zinc-500"}
          hint={m.ssl_expires_at ? `expires ${formatDateTime(m.ssl_expires_at)}` : isHttps ? "checked every 6h" : "plain HTTP"}
        />
      </div>

      <div className="card mt-6 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">Last 30 checks</h2>
          <span className="text-xs text-zinc-500">hover a bar for details</span>
        </div>
        <HealthBars checks={m.recent_checks} height="h-9" />
      </div>

      <div className="card mt-6 p-4">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-200">Response time</h2>
            <p className="text-xs text-zinc-500">Red bars mark failed checks</p>
          </div>
          <div className="flex rounded-lg border border-white/10 p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.hours}
                onClick={() => setHours(r.hours)}
                className={clsx(
                  "rounded-md px-3 py-1 text-xs font-medium transition",
                  hours === r.hours ? "bg-white/10 text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        {checks.data ? <LatencyChart checks={checks.data} hours={hours} /> : checks.error ? <ErrorState error={checks.error} /> : <Spinner />}
      </div>

      <div className="card mt-6">
        <div className="border-b border-white/[0.06] px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-200">Incident log</h2>
        </div>
        {incidents.data ? <IncidentTable incidents={incidents.data} showMonitor={false} /> : <Spinner />}
      </div>

      <MonitorFormModal open={editing} onClose={() => setEditing(false)} initial={m} onSaved={(updated) => monitor.setData(updated)} />
    </>
  );
}
