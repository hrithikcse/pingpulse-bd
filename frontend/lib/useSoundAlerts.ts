"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, ApiError } from "./api";
import type { Monitor } from "./types";
import { STATUS_CHANGED_EVENT } from "./usePolling";
import { clearVoice, onVoiceBlockedChange, speak, unlockVoice } from "./voiceQueue";

const SOUND_KEY = "pingpulse_sound_alerts";
const VOICE_KEY = "pingpulse_voice_alerts";
const POLL_MS = 1000; // how often we poll for status changes, in ms
const REQUEST_TIMEOUT_MS = 5000; // a dead link can leave a request hanging; give up and retry
const OFFLINE_AFTER_FAILURES = 3; // polls that must fail in a row before we say the server is unreachable
const VOICE_DELAY_MS = { down: 700, up: 350 }; // let the beep finish before talking

// ---------- shared state (switches, banner and watcher all read this) ----------

type AlertState = { sound: boolean; voice: boolean; needsClick: boolean };

const INITIAL: AlertState = { sound: false, voice: false, needsClick: false };
let state = INITIAL;
const listeners = new Set<() => void>();

function setState(patch: Partial<AlertState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadPrefs() {
  try {
    setState({
      sound: window.localStorage.getItem(SOUND_KEY) === "1",
      voice: window.localStorage.getItem(VOICE_KEY) === "1",
    });
  } catch {
    /* storage unavailable: both stay off */
  }
}

function writePref(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* private mode / storage unavailable: preference just won't persist */
  }
}

// one shared AudioContext; browsers block audio until a user gesture happens
// somewhere on the page, which toggling these switches on (or any click) provides
let audioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") void audioCtx.resume();
  return audioCtx;
}

function playNotes(ctx: AudioContext, pattern: "down" | "up") {
  // down = two low urgent beeps, up = one higher pleasant beep
  const notes = pattern === "down" ? [220, 220] : [660];
  let t = ctx.currentTime;
  for (const freq of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = pattern === "down" ? "square" : "sine";
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.3);
    t += 0.35;
  }
}

function beep(pattern: "down" | "up") {
  const ctx = getAudioCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    // Scheduling notes against ctx.currentTime while still suspended can
    // silently miss playback on some browsers (notably mobile Safari), since
    // the clock hasn't started advancing yet. Wait for resume() to actually
    // finish before scheduling, rather than assuming it already has.
    // A blocked resume() only settles on the next click; by then the beep is
    // stale, and several of them would all play at once, so drop it.
    const askedAt = Date.now();
    void ctx
      .resume()
      .then(() => {
        if (Date.now() - askedAt < 2000) playNotes(ctx, pattern);
      })
      .catch(() => {});
    return;
  }
  playNotes(ctx, pattern);
}

// ---------- status watcher ----------

type LiveMonitor = Pick<Monitor, "id" | "name" | "status">;
type LiveArea = { id: number; cause: string; say: string };
type Change = { id: number; status: "up" | "down"; text: string };

function findChanges(prev: Map<number, string>, list: LiveMonitor[]): Change[] {
  const changes: Change[] = [];
  for (const m of list) {
    // not in the previous poll = just added, and its first check already finished
    const was = prev.get(m.id) ?? "pending";
    if (was === m.status) continue;
    if (m.status === "down") changes.push({ id: m.id, status: "down", text: `${m.name} is down.` });
    else if (m.status === "up")
      changes.push({
        id: m.id,
        status: "up",
        text: was === "down" ? `${m.name} has recovered.` : `${m.name} is up.`,
      });
  }
  return changes;
}

function announce(pattern: "down" | "up", lines: { key: string; text: string }[]) {
  if (state.sound) beep(pattern);
  if (!state.voice) return;
  window.setTimeout(
    () => {
      if (state.voice) lines.forEach((l) => speak(l.key, l.text));
    },
    state.sound ? VOICE_DELAY_MS[pattern] : 0
  );
}

/**
 * Calls `fn` every `ms`, also while the tab is in the background. Browsers slow
 * page timers down to as little as once a minute in hidden tabs, but not timers
 * inside a Web Worker, so the clock lives in one.
 */
function startTicker(fn: () => void, ms: number): () => void {
  try {
    const url = URL.createObjectURL(
      new Blob([`setInterval(() => postMessage(0), ${ms});`], { type: "text/javascript" })
    );
    const worker = new Worker(url);
    let fallback: number | undefined;
    worker.onmessage = fn;
    worker.onerror = () => {
      if (fallback === undefined) fallback = window.setInterval(fn, ms);
    };
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
      window.clearInterval(fallback);
    };
  } catch {
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
  }
}

/**
 * Global watcher: polls /api/monitors/live every POLL_MS and fires a beep / voice
 * announcement when a monitor flips up<->down, or when the PingPulse server
 * itself becomes unreachable (e.g. this computer's own internet link is down).
 * Mounted once in the root layout, so it works on every page and in background
 * tabs.
 *
 * Honest limit: a flip can only be announced after the backend notices it,
 * which depends on LIVE_CHECK_SECONDS and FAILURE_THRESHOLD.
 */
export function useSoundAlertsWatcher() {
  useEffect(() => {
    let stopped = false;
    let inFlight = false;
    let prev: Map<number, string> | null = null;
    let prevAreas = new Map<number, string>();
    let failures = 0;
    let offline = false;

    loadPrefs();
    onVoiceBlockedChange((blocked) => setState({ needsClick: blocked }));
    // After a page load browsers refuse voice and sound until the first click.
    // Say so up front instead of failing silently when a link goes down.
    if ((state.voice || state.sound) && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      setState({ needsClick: true });
    }

    // Re-arm on every interaction, not just the first: phones can suspend audio
    // again after a while, and a timer-fired alert can't resume it by itself.
    function rearm() {
      if (state.sound) getAudioCtx();
      if (state.voice) unlockVoice();
      if (state.needsClick) setState({ needsClick: false });
    }
    // "click"/"pointerup" and "keydown" are the events browsers accept as a user gesture
    const gestures = ["click", "pointerup", "keydown"] as const;
    gestures.forEach((g) => document.addEventListener(g, rearm));

    async function tick() {
      if (inFlight) return; // a slow reply must never overwrite a newer one
      if (document.visibilityState !== "visible" && !state.sound && !state.voice) return;
      inFlight = true;
      const abort = new AbortController();
      const timer = window.setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
      try {
        const [list, areas] = await Promise.all([
          api<LiveMonitor[]>("/api/monitors/live", { signal: abort.signal }),
          api<LiveArea[]>("/api/areas/live", { signal: abort.signal }),
        ]);
        if (stopped) return;
        failures = 0;
        if (offline) {
          offline = false;
          announce("up", [{ key: "server", text: "Connection to the monitoring server is back." }]);
        }
        if (prev) {
          const changes = findChanges(prev, list);
          // make the tables on screen match what is being announced
          if (changes.length) window.dispatchEvent(new Event(STATUS_CHANGED_EVENT));
          for (const status of ["down", "up"] as const) {
            const lines = changes.filter((c) => c.status === status);
            if (lines.length) announce(status, lines.map((c) => ({ key: `monitor-${c.id}`, text: c.text })));
          }
        }
        if (prev) {
          // The cause follows some seconds after the "is down" lines, once it is certain.
          // Areas cut off by another one stay quiet: the broken area is announced instead.
          const changed = areas.filter((a) => {
            const was = prevAreas.get(a.id) ?? "ok";
            return was !== a.cause && a.cause !== "upstream" && !(was === "upstream" && a.cause === "ok");
          });
          if (changed.length) window.dispatchEvent(new Event(STATUS_CHANGED_EVENT));
          if (state.voice) changed.forEach((a) => speak(`area-${a.id}`, a.say));
        }
        prevAreas = new Map(areas.map((a) => [a.id, a.cause]));
        prev = new Map(list.map((m) => [m.id, m.status]));
      } catch (e) {
        if (stopped || !(e instanceof ApiError) || e.status !== 0) return;
        failures += 1;
        // `prev` is only set once we have been connected, so a backend that was never started stays quiet
        if (prev && !offline && failures >= OFFLINE_AFTER_FAILURES) {
          offline = true;
          announce("down", [
            { key: "server", text: "Cannot reach the monitoring server. Check your internet connection." },
          ]);
        }
      } finally {
        window.clearTimeout(timer);
        inFlight = false;
      }
    }

    void tick();
    const stopTicker = startTicker(() => void tick(), POLL_MS);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      stopTicker();
      document.removeEventListener("visibilitychange", onVisible);
      gestures.forEach((g) => document.removeEventListener(g, rearm));
    };
  }, []);
}

// ---------- UI hooks ----------

/** Manually fire a down-beep + voice line, for a "Test" button — independent of any monitor. */
export function testAlertNow() {
  beep("down");
  unlockVoice();
  window.setTimeout(() => speak("test", "Test alert. This is how a down alert sounds."), VOICE_DELAY_MS.down);
}

function setSound(value: boolean) {
  setState({ sound: value });
  writePref(SOUND_KEY, value);
  if (value) beep("up"); // audible confirmation
}

function setVoice(value: boolean) {
  setState({ voice: value });
  writePref(VOICE_KEY, value);
  if (value) {
    unlockVoice();
    speak("test", "Voice alerts are on.");
  } else {
    clearVoice();
  }
}

/** Current switches plus their setters; every component using this stays in sync. */
export function useSoundAlertPrefs() {
  const current = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  return { ...current, setSound, setVoice };
}
