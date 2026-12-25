export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  let s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s || parts.length === 0) parts.push(`${s}s`);
  return parts.slice(0, 2).join(" ");
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 5) return "just now";
  if (diff < 60) return `${Math.floor(diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatUptime(p: number | null | undefined): string {
  if (p == null) return "—";
  if (p === 100) return "100%";
  return `${p.toFixed(2)}%`;
}

export function uptimeTone(p: number | null | undefined): string {
  if (p == null) return "text-zinc-500";
  if (p >= 99.5) return "text-emerald-400";
  if (p >= 95) return "text-amber-400";
  return "text-rose-400";
}

export function latencyTone(ms: number | null | undefined): string {
  if (ms == null) return "text-zinc-500";
  if (ms < 400) return "text-emerald-400";
  if (ms < 1200) return "text-amber-400";
  return "text-rose-400";
}

export function sslInfo(iso: string | null | undefined): { label: string; tone: string } {
  if (!iso) return { label: "—", tone: "text-zinc-500" };
  const days = Math.floor((new Date(iso).getTime() - Date.now()) / 86400000);
  if (days < 0) return { label: "Expired", tone: "text-rose-400" };
  if (days <= 14) return { label: `${days} days left`, tone: "text-rose-400" };
  if (days <= 30) return { label: `${days} days left`, tone: "text-amber-400" };
  return { label: `${days} days left`, tone: "text-emerald-400" };
}

export function intervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
