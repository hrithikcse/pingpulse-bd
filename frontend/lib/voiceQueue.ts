"use client";

/**
 * Voice announcements on top of the browser's speechSynthesis.
 *
 * Lines are spoken one after another (a new line never cancels the one before
 * it), and anything the browser refuses to play is kept and spoken on the
 * user's next click instead of being lost.
 */

type Line = { key: string; text: string };

const START_TIMEOUT_MS = 5000; // engine accepted the line but never started it
const SPEAK_TIMEOUT_MS = 20000; // engine started but never reported the end

let queue: Line[] = [];
let current: Line | null = null;
// module-level reference: Chrome can garbage-collect a live utterance, and then onend never fires
let currentUtterance: SpeechSynthesisUtterance | null = null;
let watchdog: number | undefined;
let blocked = false;
let primed = false; // has anything been spoken from a click yet?
let onBlockedChange: (blocked: boolean) => void = () => {};

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
}

export function onVoiceBlockedChange(listener: (blocked: boolean) => void) {
  onBlockedChange = listener;
}

function setBlocked(value: boolean) {
  if (blocked === value) return;
  blocked = value;
  onBlockedChange(value);
}

/** Prefer a voice installed on the device: online voices go silent when the internet link is down. */
function pickVoice(s: SpeechSynthesis): SpeechSynthesisVoice | null {
  const english = s.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en"));
  const local = english.filter((v) => v.localService);
  return local.find((v) => v.default) ?? local[0] ?? english[0] ?? null;
}

function pump() {
  const s = synth();
  if (!s || current || blocked) return;
  const line = queue.shift();
  if (!line) return;

  const utter = new SpeechSynthesisUtterance(line.text);
  const voice = pickVoice(s);
  if (voice) utter.voice = voice;
  utter.lang = voice?.lang ?? "en-US";
  current = line;
  currentUtterance = utter;

  let finished = false;
  const finish = (retryOnClick: boolean) => {
    if (finished) return; // late events from an utterance we already gave up on
    finished = true;
    window.clearTimeout(watchdog);
    current = null;
    currentUtterance = null;
    if (retryOnClick) {
      // a newer line about the same thing wins over this one
      if (!queue.some((q) => q.key === line.key)) queue.unshift(line);
      setBlocked(true);
      return;
    }
    // speaking again from inside onend is unreliable in some browsers
    window.setTimeout(pump, 50);
  };

  utter.onstart = () => {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => {
      finish(false);
      s.cancel();
    }, SPEAK_TIMEOUT_MS);
  };
  utter.onend = () => finish(false);
  utter.onerror = (e) => finish(e.error === "not-allowed");
  watchdog = window.setTimeout(() => {
    finish(true);
    s.cancel(); // clear the stuck engine so the retry starts clean
  }, START_TIMEOUT_MS);

  if (s.paused) s.resume();
  s.speak(utter);
}

/** Queue a line. A waiting line with the same key is replaced, so only the latest state is spoken. */
export function speak(key: string, text: string) {
  if (!synth()) return;
  queue = queue.filter((q) => q.key !== key);
  queue.push({ key, text });
  pump();
}

/** Call from a real click / key press: lets the browser play voice, then speaks whatever was waiting. */
export function unlockVoice() {
  setBlocked(false);
  const s = synth();
  if (s && !primed) {
    // iOS only allows timer-fired speech after one line was spoken inside a tap
    primed = true;
    const silent = new SpeechSynthesisUtterance(" ");
    silent.volume = 0;
    s.speak(silent);
  }
  pump();
}

/** Voice alerts were switched off: stop talking and forget waiting lines. */
export function clearVoice() {
  queue = [];
  setBlocked(false);
  synth()?.cancel();
}
