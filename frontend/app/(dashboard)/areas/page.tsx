"use client";

import clsx from "clsx";
import { BatteryWarning, Cable, CheckCircle2, HelpCircle, MapPin, Pencil, Plus, Server, Trash2, Unplug, Zap } from "lucide-react";
import { useState } from "react";
import { AreaFormModal } from "@/components/AreaFormModal";
import { ErrorState, Spinner } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { StatusDot } from "@/components/StatusDot";
import { api, ApiError } from "@/lib/api";
import { formatDateTime, formatDuration, timeAgo } from "@/lib/format";
import type { Area, Monitor, Outage } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";

const LOOK = {
  ok: { icon: CheckCircle2, tone: "text-emerald-400" },
  power: { icon: Zap, tone: "text-amber-400" },
  battery: { icon: BatteryWarning, tone: "text-amber-400" },
  fiber: { icon: Cable, tone: "text-rose-400" },
  ups_device: { icon: Unplug, tone: "text-rose-400" },
  upstream: { icon: Cable, tone: "text-zinc-400" },
  core: { icon: Server, tone: "text-rose-400" },
  unknown: { icon: HelpCircle, tone: "text-zinc-400" },
} as const;

const REAL_CAUSES = [
  { value: "power", label: "Power cut" },
  { value: "battery", label: "Power cut, battery empty" },
  { value: "fiber", label: "Fiber fault" },
  { value: "ups_device", label: "UPS or its device failed" },
  { value: "other", label: "Something else" },
];

export default function AreasPage() {
  const areas = usePolling(() => api<Area[]>("/api/areas"), 5000);
  const outages = usePolling(() => api<Outage[]>("/api/outages?limit=100"), 10000);
  const accuracy = usePolling(() => api<{ confirmed: number; correct: number }>("/api/outages/accuracy"), 30000);
  const monitors = usePolling(() => api<Monitor[]>("/api/monitors"), 60000);
  const [editing, setEditing] = useState<Area | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const list = areas.data ?? [];
  const log = outages.data ?? [];
  const nameOf = (id: number | null) => list.find((a) => a.id === id)?.name;
  const score = accuracy.data;

  function openForm(area: Area | null) {
    void monitors.refresh();
    setEditing(area);
    setFormOpen(true);
  }

  async function remove(area: Area) {
    if (!window.confirm(`Delete area "${area.name}" and its outage history? Its monitors stay.`)) return;
    try {
      await api(`/api/areas/${area.id}`, { method: "DELETE" });
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : String(e));
    }
    void areas.refresh();
    void outages.refresh();
    void accuracy.refresh();
  }

  async function confirmCause(outage: Outage, value: string) {
    try {
      await api(`/api/outages/${outage.id}`, {
        method: "PATCH",
        body: JSON.stringify({ confirmed_cause: value || null }),
      });
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : String(e));
    }
    void outages.refresh();
    void accuracy.refresh();
  }

  return (
    <>
      <PageHeader
        title="Areas"
        subtitle="Tells a power cut from a fiber fault, so you know when to send a technician."
        actions={
          <button className="btn-primary" onClick={() => openForm(null)}>
            <Plus className="h-4 w-4" /> Add area
          </button>
        }
      />

      {areas.loading && !areas.data ? (
        <Spinner />
      ) : areas.error && !areas.data ? (
        <ErrorState error={areas.error} onRetry={areas.refresh} />
      ) : list.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-12 text-center">
          <MapPin className="h-10 w-10 text-emerald-500/60" />
          <div className="font-medium text-zinc-200">No areas yet</div>
          <p className="max-w-md text-sm text-zinc-500">
            Put two small devices in each area: one plugged into the wall, one on a UPS. Add both as monitors, then add the
            area here.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((a) => {
            const incomplete = a.mains_monitor_id == null || a.ups_monitor_id == null;
            const { icon: Icon, tone } = LOOK[a.cause];
            return (
              <div key={a.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-zinc-100">{a.name}</h3>
                    <div className="truncate text-xs text-zinc-500">
                      {a.parent_id ? `Line comes from ${nameOf(a.parent_id) ?? "another area"}` : "Connected to the main office"}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      className="rounded-md p-1.5 text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
                      onClick={() => openForm(a)}
                      aria-label={`Edit ${a.name}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      className="rounded-md p-1.5 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-300"
                      onClick={() => remove(a)}
                      aria-label={`Delete ${a.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className={clsx("mt-4 flex items-center gap-2 text-base font-semibold", tone)}>
                  <Icon className="h-5 w-5 shrink-0" /> {a.label}
                </div>
                {a.cause !== "ok" && (
                  <div className="mt-1 space-y-1 text-sm">
                    <p className="text-zinc-200">{a.action}</p>
                    <p lang="bn" className="text-zinc-300">{a.action_bn}</p>
                    <p className="text-xs text-zinc-500">
                      {a.evidence} Started {timeAgo(a.since)}.
                    </p>
                  </div>
                )}
                {incomplete && <p className="mt-2 text-xs text-amber-400">Needs both devices before it can find the cause.</p>}

                <div className="mt-auto flex flex-wrap gap-1.5 pt-4 text-xs text-zinc-300">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.04] px-2 py-1">
                    <StatusDot status={a.mains_status ?? "paused"} size="sm" /> No UPS
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.04] px-2 py-1">
                    <StatusDot status={a.ups_status ?? "paused"} size="sm" /> On UPS
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {log.length > 0 && (
        <div className="card mt-6">
          <div className="flex flex-col gap-1 border-b border-white/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">Outage log</h2>
            <span className="text-xs text-zinc-500">
              {score && score.confirmed > 0
                ? `Right in ${score.correct} of ${score.confirmed} confirmed outages (${Math.round((100 * score.correct) / score.confirmed)}%)`
                : "Record the real cause to measure accuracy"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className="th">Area</th>
                  <th className="th">Diagnosis</th>
                  <th className="th">Started</th>
                  <th className="th">Lasted</th>
                  <th className="th">Real cause</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {log.map((o) => (
                  <tr key={o.id}>
                    <td className="td text-zinc-100">{o.area_name}</td>
                    <td className={clsx("td", LOOK[o.cause].tone)} title={o.evidence}>{o.label}</td>
                    <td className="td whitespace-nowrap text-zinc-400">{formatDateTime(o.started_at)}</td>
                    <td className="td whitespace-nowrap font-mono text-zinc-400">
                      {o.resolved_at ? formatDuration(o.duration_seconds) : "Ongoing"}
                    </td>
                    <td className="td">
                      {o.cause === "upstream" || o.cause === "core" ? (
                        <span className="text-zinc-600">—</span>
                      ) : (
                        <select
                          className="input py-1.5"
                          aria-label={`Real cause for ${o.area_name}`}
                          value={o.confirmed_cause ?? ""}
                          onChange={(e) => confirmCause(o, e.target.value)}
                        >
                          <option value="">Not confirmed</option>
                          {REAL_CAUSES.map((c) => (
                            <option key={c.value} value={c.value}>{c.label}</option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AreaFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={editing}
        areas={list}
        monitors={monitors.data ?? []}
        onSaved={() => void areas.refresh()}
      />
    </>
  );
}
