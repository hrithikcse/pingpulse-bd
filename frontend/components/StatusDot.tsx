import clsx from "clsx";
import type { MonitorStatus } from "@/lib/types";

const DOT: Record<MonitorStatus, string> = {
  up: "bg-emerald-500",
  down: "bg-rose-500",
  pending: "bg-amber-400",
  paused: "bg-zinc-500",
};

const BADGE: Record<MonitorStatus, string> = {
  up: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  down: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  pending: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  paused: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
};

const LABEL: Record<MonitorStatus, string> = {
  up: "Operational",
  down: "Down",
  pending: "Pending",
  paused: "Paused",
};

export function StatusDot({ status, size = "md" }: { status: MonitorStatus; size?: "sm" | "md" | "lg" }) {
  const dim = size === "sm" ? "h-2 w-2" : size === "lg" ? "h-4 w-4" : "h-3 w-3";
  const pulse = status === "up" || status === "down";
  return (
    <span className={clsx("relative inline-flex shrink-0", dim)}>
      {pulse && (
        <span
          className={clsx(
            "absolute inline-flex h-full w-full animate-ping rounded-full opacity-60",
            DOT[status],
            status === "up" && "[animation-duration:2s]"
          )}
        />
      )}
      <span className={clsx("relative inline-flex rounded-full", dim, DOT[status])} />
    </span>
  );
}

export function StatusBadge({ status }: { status: MonitorStatus }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium",
        BADGE[status]
      )}
    >
      <StatusDot status={status} size="sm" />
      {LABEL[status]}
    </span>
  );
}
