import clsx from "clsx";
import { formatDateTime, formatLatency } from "@/lib/format";

interface Bar {
  checked_at: string;
  is_up: boolean;
  latency_ms: number | null;
  error?: string | null;
}

export function HealthBars({
  checks,
  total = 30,
  height = "h-7",
}: {
  checks: Bar[];
  total?: number;
  height?: string;
}) {
  const recent = checks.slice(-total);
  const empty = Math.max(0, total - recent.length);

  return (
    <div className="flex items-end gap-[3px]" aria-label="Last checks">
      {Array.from({ length: empty }).map((_, i) => (
        <span key={`e${i}`} className={clsx("w-[5px] flex-1 rounded-sm bg-white/[0.06]", height)} title="No data yet" />
      ))}
      {recent.map((c, i) => (
        <span
          key={`${c.checked_at}-${i}`}
          className={clsx(
            "w-[5px] flex-1 rounded-sm transition-opacity hover:opacity-70",
            height,
            c.is_up ? "bg-emerald-500/90" : "bg-rose-500"
          )}
          title={`${formatDateTime(c.checked_at)} — ${
            c.is_up ? `Up · ${formatLatency(c.latency_ms)}` : `Down${c.error ? ` · ${c.error}` : ""}`
          }`}
        />
      ))}
    </div>
  );
}
