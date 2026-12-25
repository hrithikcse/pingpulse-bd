"use client";

import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CheckPoint } from "@/lib/types";
import { formatLatency } from "@/lib/format";

interface Row {
  ts: number;
  latency: number | null;
  down: number;
  error: string | null;
  status: number | null;
}

function tickLabel(ts: number, hours: number) {
  const d = new Date(ts);
  if (hours > 24) return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border border-white/10 bg-ink-900 px-3 py-2 text-xs shadow-xl">
      <div className="text-zinc-400">
        {new Date(row.ts).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      </div>
      {row.down ? (
        <div className="mt-1 font-medium text-rose-400">Down{row.error ? ` — ${row.error}` : ""}</div>
      ) : (
        <div className="mt-1 font-mono text-emerald-400">
          {formatLatency(row.latency)}
          {row.status ? <span className="ml-2 text-zinc-500">HTTP {row.status}</span> : null}
        </div>
      )}
    </div>
  );
}

export function LatencyChart({ checks, hours }: { checks: CheckPoint[]; hours: number }) {
  const data: Row[] = checks.map((c) => ({
    ts: new Date(c.checked_at).getTime(),
    latency: c.is_up ? c.latency_ms : null,
    down: c.is_up ? 0 : 1,
    error: c.error,
    status: c.status_code,
  }));

  if (data.length === 0) {
    return <div className="flex h-64 items-center justify-center text-sm text-zinc-500">No checks in this range yet.</div>;
  }

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
          <defs>
            <linearGradient id="latFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(255,255,255,0.04)" vertical={false} />
          <XAxis
            dataKey="ts"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(v: number) => tickLabel(v, hours)}
            stroke="#52525b"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
          />
          <YAxis
            yAxisId="lat"
            stroke="#52525b"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => `${Math.round(v)}ms`}
            width={56}
          />
          <YAxis yAxisId="down" hide domain={[0, 1]} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: "rgba(255,255,255,0.1)" }} />
          <Bar yAxisId="down" dataKey="down" fill="rgba(244,63,94,0.35)" barSize={4} isAnimationActive={false} />
          <Area
            yAxisId="lat"
            type="monotone"
            dataKey="latency"
            stroke="#10b981"
            strokeWidth={2}
            fill="url(#latFill)"
            connectNulls={false}
            dot={false}
            activeDot={{ r: 4, fill: "#10b981", stroke: "#07090d" }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
