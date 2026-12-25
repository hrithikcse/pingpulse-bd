import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import type { Incident } from "@/lib/types";
import { formatDateTime, formatDuration } from "@/lib/format";

export function IncidentTable({ incidents, showMonitor = true }: { incidents: Incident[]; showMonitor?: boolean }) {
  if (incidents.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-zinc-500">
        <CheckCircle2 className="h-6 w-6 text-emerald-500/70" />
        No incidents recorded. Everything has been running smoothly.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px]">
        <thead className="border-b border-white/[0.06]">
          <tr>
            <th className="th">Status</th>
            {showMonitor && <th className="th">Monitor</th>}
            <th className="th">Reason</th>
            <th className="th">Started</th>
            <th className="th">Recovered</th>
            <th className="th text-right">Duration</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {incidents.map((i) => (
            <tr key={i.id} className="hover:bg-white/[0.02]">
              <td className="td">
                {i.ongoing ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" /> Ongoing
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300">
                    Resolved
                  </span>
                )}
              </td>
              {showMonitor && (
                <td className="td">
                  <Link href={`/monitors/${i.monitor_id}`} className="font-medium text-zinc-200 hover:text-emerald-400">
                    {i.monitor_name}
                  </Link>
                </td>
              )}
              <td className="td max-w-xs">
                <span className="font-mono text-xs text-rose-300/90">{i.reason}</span>
              </td>
              <td className="td whitespace-nowrap text-zinc-400">{formatDateTime(i.started_at)}</td>
              <td className="td whitespace-nowrap text-zinc-400">{i.resolved_at ? formatDateTime(i.resolved_at) : "—"}</td>
              <td className="td whitespace-nowrap text-right font-mono text-zinc-300">{formatDuration(i.duration_seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
