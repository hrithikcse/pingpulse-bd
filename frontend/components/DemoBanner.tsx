"use client";

import clsx from "clsx";
import { FlaskConical, Mic } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { getStory, subscribeStory, waitingStory } from "@/lib/demo";
import { useSoundAlertPrefs } from "@/lib/useSoundAlerts";

/** Shown on every page of the demo site, so nobody takes the simulated data for a real network. */
export function DemoBanner() {
  const story = useSyncExternalStore(subscribeStory, getStory, waitingStory);
  const { voice, setVoice } = useSoundAlertPrefs();
  const pathname = usePathname();

  return (
    <div className="mb-6 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] p-4 text-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2 font-semibold text-amber-300">
            <FlaskConical className="h-4 w-4 shrink-0" /> Demo only: simulated network, no real ISP
          </div>
          <p className="mt-1 text-zinc-400">Faults happen by themselves at random. The app has to work out the cause.</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {pathname !== "/areas" && <Link href="/areas" className="btn-secondary">See diagnosis</Link>}
          {!voice && (
            <button type="button" className="btn-secondary" onClick={() => setVoice(true)}>
              <Mic className="h-4 w-4" /> Turn on voice
            </button>
          )}
        </div>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-2 border-t border-amber-400/15 pt-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-zinc-500">What really happened</dt>
          <dd className="text-zinc-100">{story.real}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">What the app says</dt>
          <dd className={clsx(story.verdict && story.correct ? "text-emerald-400" : "text-zinc-300")}>
            {story.verdict ? `${story.verdict}${story.correct ? " ✓ matches what happened" : ""}` : "No diagnosis yet"}
          </dd>
        </div>
      </dl>
    </div>
  );
}