"use client";

import { VolumeX } from "lucide-react";
import { useSoundAlertPrefs, useSoundAlertsWatcher } from "@/lib/useSoundAlerts";

/** Mounted once in the root layout so alerts fire no matter which page is open. */
export function SoundAlertsProvider() {
  useSoundAlertsWatcher();
  const { sound, voice, needsClick } = useSoundAlertPrefs();
  if (!needsClick || (!sound && !voice)) return null;

  // Any click on the page unlocks audio; this button just makes that obvious.
  return (
    <button
      type="button"
      className="fixed bottom-4 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-medium text-zinc-950 shadow-lg"
    >
      <VolumeX className="h-4 w-4 shrink-0" />
      Alerts are muted by the browser. Click to turn them on.
    </button>
  );
}
