"use client";

import clsx from "clsx";
import { useState } from "react";
import { api } from "@/lib/api";
import type { Incident } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";
import { formatDuration } from "@/lib/format";
import { PageHeader } from "@/components/PageHeader";
import { IncidentTable } from "@/components/IncidentTable";
import { ErrorState, Spinner } from "@/components/ErrorState";

const FILTERS = [
  { key: "all", label: "All", query: "" },
  { key: "ongoing", label: "Ongoing", query: "&ongoing=true" },
  { key: "resolved", label: "Resolved", query: "&ongoing=false" },
] as const;

export default function IncidentsPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const query = FILTERS.find((f) => f.key === filter)?.query ?? "";
  const incidents = usePolling(() => api<Incident[]>(`/api/incidents?limit=500${query}`), 20000, filter);

  const list = incidents.data ?? [];
  const totalDowntime = list.reduce((sum, i) => sum + i.duration_seconds, 0);

  return (
    <>
      <PageHeader
        title="Incidents"
        subtitle={`${list.length} incident${list.length === 1 ? "" : "s"} · ${formatDuration(totalDowntime)} total downtime`}
        actions={
          <div className="flex rounded-lg border border-white/10 p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={clsx(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition",
                  filter === f.key ? "bg-white/10 text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        }
      />
      <div className="card">
        {incidents.loading && !incidents.data ? (
          <Spinner />
        ) : incidents.error && !incidents.data ? (
          <div className="p-4">
            <ErrorState error={incidents.error} onRetry={incidents.refresh} />
          </div>
        ) : (
          <IncidentTable incidents={list} />
        )}
      </div>
    </>
  );
}
