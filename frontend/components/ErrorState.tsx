import Link from "next/link";
import { AlertTriangle, KeyRound } from "lucide-react";
import type { ApiError } from "@/lib/api";

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const auth = error.status === 401;
  return (
    <div className="card flex flex-col items-center gap-3 p-8 text-center">
      {auth ? <KeyRound className="h-8 w-8 text-amber-400" /> : <AlertTriangle className="h-8 w-8 text-rose-400" />}
      <div className="max-w-md text-sm text-zinc-300">{error.message}</div>
      <div className="flex gap-2">
        {auth && (
          <Link href="/settings" className="btn-primary">
            Enter admin token
          </Link>
        )}
        {onRetry && (
          <button onClick={onRetry} className="btn-secondary">
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 p-10 text-sm text-zinc-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-400" />
      {label}
    </div>
  );
}
