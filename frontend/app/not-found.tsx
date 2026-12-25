import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-center">
      <div className="font-mono text-5xl font-semibold text-emerald-400">404</div>
      <p className="text-zinc-500">This page doesn&apos;t exist.</p>
      <Link href="/" className="btn-secondary mt-2">
        Back to dashboard
      </Link>
    </div>
  );
}
