/**
 * Demo mode: the whole backend, imitated inside the visitor's browser.
 *
 * Used for the public demo site, which has no server. A small pretend ISP breaks
 * at random; the diagnosis rules are a port of backend/app/diagnosis.py, so what
 * the page concludes is worked out from the device states, not scripted.
 * Nothing here talks to a network and nothing is saved.
 */
import { ApiError } from "./api";
import type { Area, CheckPoint, Incident, Monitor, Outage, OutageCause } from "./types";
import { STATUS_CHANGED_EVENT } from "./usePolling";

type Cause = OutageCause | "ok";
type Fault = "power" | "battery" | "fiber" | "ups_device";
type Signals = { id: number; parent_id: number | null; mains: boolean | null; ups: boolean | null };

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DETECT_MS = 3 * SEC; // the real app notices a dead device after about this long
const SETTLE_MS = 6 * SEC; // the real app waits 10 s; shortened so visitors don't have to
const CHECK_EVERY_S = 30;

// ---------- diagnosis (keep in step with backend/app/diagnosis.py) ----------

const CAUSES: Record<OutageCause, { label: string; action: string; action_bn: string }> = {
  power: { label: "Power cut", action: "Do not send a technician", action_bn: "কারেন্ট গেছে। লোক পাঠাবেন না।" },
  battery: { label: "Power cut, battery empty", action: "Do not send a technician yet", action_bn: "কারেন্ট নেই, ব্যাটারিও শেষ। এখনই লোক পাঠাবেন না।" },
  fiber: { label: "Fiber fault", action: "Send a technician now", action_bn: "ফাইবার কাটা। এখনই লোক পাঠান।" },
  ups_device: { label: "UPS or its device failed", action: "Check the UPS", action_bn: "লাইন ঠিক আছে, UPS বা তার ডিভাইস নষ্ট। চেক করুন।" },
  upstream: { label: "Cut off by the area before it", action: "Fix the area before it first", action_bn: "আগের এলাকার সমস্যায় বন্ধ। আগে সেটা ঠিক করুন।" },
  core: { label: "Main uplink or this server is offline", action: "Check the main office first", action_bn: "মেইন লাইন বা সার্ভার বন্ধ। আগে অফিস চেক করুন।" },
  unknown: { label: "Not enough evidence", action: "Call the area to confirm", action_bn: "কারণ নিশ্চিত না। ফোন করে জেনে নিন।" },
};

function cutOff(a: Signals): boolean {
  const known = [a.mains, a.ups].filter((s) => s !== null);
  return known.length > 0 && !known.some(Boolean);
}

function parentCutOff(area: Signals, all: Signals[]): boolean {
  const find = (id: number | null) => all.find((a) => a.id === id);
  const seen = new Set([area.id]);
  let parent = find(area.parent_id);
  while (parent && !seen.has(parent.id)) {
    if (cutOff(parent)) return true;
    seen.add(parent.id);
    parent = find(parent.parent_id);
  }
  return false;
}

export function diagnose(area: Signals, all: Signals[], previous: Cause): [Cause, string] {
  if (!cutOff(area)) {
    if (area.mains === false) return ["power", "The device without a UPS is down, the one on the UPS still answers."];
    if (area.ups === false) return ["ups_device", "The device without a UPS answers, so power and line are fine."];
    return ["ok", ""];
  }
  if (parentCutOff(area, all)) return ["upstream", "An area between this one and the main office is also unreachable."];
  if (previous === "power" || previous === "battery")
    return ["battery", "Power was already out, then the UPS device went silent too."];
  const roots = all.filter((a) => a.parent_id === null && !(a.mains === null && a.ups === null));
  if (roots.length >= 2 && roots.every(cutOff))
    return ["core", "Every area went silent, which points to the main uplink, not to one area."];
  if (area.mains === null || area.ups === null)
    return ["unknown", "Only one device is set up here, so power and fiber look the same."];
  if (previous === "ups_device")
    return ["unknown", "The UPS device was already dead, so power and fiber look the same."];
  if (previous === "upstream") return ["unknown", "Still silent after the area before it came back."];
  return ["fiber", "Both devices went silent together. A power cut would have left the UPS device up."];
}

// ---------- the pretend ISP ----------

const AREAS = [
  { id: 1, name: "Mirpur", parent_id: null, mains: 1, ups: 2 },
  { id: 2, name: "Pallabi", parent_id: 1, mains: 3, ups: 4 },
  { id: 3, name: "Uttara", parent_id: null, mains: 5, ups: 6 },
];
const DEVICES = AREAS.flatMap((a) => [
  { id: a.mains, name: `${a.name} mains`, url: `ping://10.99.${a.id}.2`, base: 4 + a.id * 3 },
  { id: a.ups, name: `${a.name} ups`, url: `ping://10.99.${a.id}.6`, base: 3 + a.id * 3 },
]);

type FaultEvent = { area: number; fault: Fault; start: number; upsDies: number | null; end: number | null };
type Down = { id: number; monitor: number; start: number; end: number | null };

const loadedAt = Date.now();
const ago = (hours: number) => loadedAt - hours * HOUR;

/** Made-up history, so charts and logs are not empty on arrival. */
const events: FaultEvent[] = [
  { area: 3, fault: "battery", start: ago(20), upsDies: ago(18.7), end: ago(18.2) },
  { area: 1, fault: "fiber", start: ago(9.4), upsDies: null, end: ago(8.6) },
  { area: 2, fault: "ups_device", start: ago(5.6), upsDies: null, end: ago(5.3) },
  { area: 3, fault: "power", start: ago(3.1), upsDies: null, end: ago(2.1) },
];
let downs: Down[] = [];
let outages: Outage[] = [];
let nextId = 1;

const areaById = (id: number) => AREAS.find((a) => a.id === id)!;
const iso = (t: number) => new Date(t).toISOString();

function deadDevices(e: FaultEvent, t: number): number[] {
  if (t < e.start || (e.end !== null && t >= e.end)) return [];
  const area = areaById(e.area);
  if (e.fault === "power") return [area.mains];
  if (e.fault === "ups_device") return [area.ups];
  if (e.fault === "battery") return e.upsDies !== null && t >= e.upsDies ? lineDead(area.id) : [area.mains];
  return lineDead(area.id);
}

/** Every device in this area and in the areas whose line runs through it. */
function lineDead(areaId: number): number[] {
  return AREAS.filter((a) => a.id === areaId || a.parent_id === areaId).flatMap((a) => [a.mains, a.ups]);
}

function signalsFrom(isDown: (monitor: number) => boolean): Signals[] {
  return AREAS.map((a) => ({ id: a.id, parent_id: a.parent_id, mains: !isDown(a.mains), ups: !isDown(a.ups) }));
}

function seedHistory() {
  for (const e of events) {
    const end = e.end!;
    const dead = deadDevices(e, end - 1);
    for (const monitor of dead) {
      const startedWith = deadDevices(e, e.start).includes(monitor);
      downs.push({ id: nextId++, monitor, start: startedWith ? e.start : e.upsDies!, end });
    }
    const signals = signalsFrom((m) => dead.includes(m));
    for (const s of signals) {
      const [cause, evidence] = diagnose(s, signals, e.fault === "battery" && s.id === e.area ? "power" : "ok");
      if (cause === "ok") continue;
      outages.push(makeOutage(s.id, cause, evidence, e.start, end));
    }
  }
}

function makeOutage(area: number, cause: OutageCause, evidence: string, start: number, end: number | null): Outage {
  return {
    id: nextId++,
    area_name: areaById(area).name,
    cause,
    label: CAUSES[cause].label,
    evidence,
    confirmed_cause: null,
    started_at: iso(start),
    resolved_at: end === null ? null : iso(end),
    duration_seconds: 0,
  };
}

// ---------- live simulation ----------

export type DemoStory = { real: string; verdict: string | null; correct: boolean };
const WAITING: DemoStory = { real: "Everything is running. Something will break in a few seconds.", verdict: null, correct: false };

let story = WAITING;
const listeners = new Set<() => void>();
export const getStory = () => story;
export const waitingStory = () => WAITING;
export function subscribeStory(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setStory(next: DemoStory) {
  story = next;
  listeners.forEach((l) => l());
}

const REAL: Record<Fault, (area: string) => string> = {
  power: (a) => `Load shedding in ${a}.`,
  battery: (a) => `Load shedding in ${a}, and the UPS battery will run out too.`,
  fiber: (a) => `The fiber to ${a} was cut.`,
  ups_device: (a) => `The device on the UPS in ${a} broke.`,
};

const between = (min: number, max: number) => (min + Math.random() * (max - min)) * SEC;

let live: FaultEvent | null = null;
let nextFaultAt = loadedAt + 6 * SEC;
let clearAt: number | null = null;
const seenDown = new Map<number, number>(); // monitor -> when it really died / came back
const pending = new Map<number, { cause: Cause; since: number }>();
let started = false;

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  seedHistory();
  window.setInterval(tick, 500);
}

const openDown = (monitor: number) => downs.find((d) => d.monitor === monitor && d.end === null);
const openOutage = (areaId: number) => outages.find((o) => o.area_name === areaById(areaId).name && o.resolved_at === null);

function tick() {
  const now = Date.now();
  let changed = false;
  stepFaults(now);
  const dead = live ? deadDevices(live, now) : [];

  for (const { id } of DEVICES) {
    const isDead = dead.includes(id);
    const down = openDown(id);
    if (isDead === Boolean(down)) {
      seenDown.delete(id);
      continue;
    }
    if (!seenDown.has(id)) seenDown.set(id, now);
    const since = seenDown.get(id)!;
    if (now - since < (isDead ? DETECT_MS : SEC)) continue;
    seenDown.delete(id);
    changed = true;
    if (down) down.end = now;
    else downs.push({ id: nextId++, monitor: id, start: since, end: null });
  }

  const signals = signalsFrom((m) => Boolean(openDown(m)));
  for (const s of signals) {
    const outage = openOutage(s.id);
    const current: Cause = outage?.cause ?? "ok";
    const [cause, evidence] = diagnose(s, signals, current);
    if (cause === current) {
      pending.delete(s.id);
      continue;
    }
    const waiting = pending.get(s.id);
    if (!waiting || waiting.cause !== cause) {
      pending.set(s.id, { cause, since: now });
      continue;
    }
    if (now - waiting.since < SETTLE_MS) continue;
    pending.delete(s.id);
    changed = true;
    if (cause === "ok") outage!.resolved_at = iso(waiting.since);
    else if (outage) Object.assign(outage, { cause, evidence, label: CAUSES[cause].label });
    else outages.push(makeOutage(s.id, cause, evidence, waiting.since, null));
    if (live && s.id === live.area && cause !== "ok") {
      setStory({ ...story, verdict: CAUSES[cause].label, correct: cause === live.fault });
    }
  }
  if (changed) window.dispatchEvent(new Event(STATUS_CHANGED_EVENT));
}

function stepFaults(now: number) {
  if (!live) {
    if (now < nextFaultAt) return;
    const fault = (["power", "power", "fiber", "fiber", "battery", "ups_device"] as const)[Math.floor(Math.random() * 6)];
    const area = AREAS[Math.floor(Math.random() * AREAS.length)];
    live = { area: area.id, fault, start: now, upsDies: null, end: null };
    events.push(live);
    clearAt = null;
    setStory({ real: REAL[fault](area.name), verdict: null, correct: false });
    return;
  }
  const cause = openOutage(live.area)?.cause;
  if (live.fault === "battery" && live.upsDies === null && cause === "power") live.upsDies = now + 4 * SEC;
  if (cause === live.fault && clearAt === null) clearAt = now + between(10, 16);
  if (clearAt !== null && now >= clearAt) {
    live.end = now;
    live = null;
    nextFaultAt = now + between(12, 18);
    setStory({ real: "Repaired. The next fault comes in a few seconds.", verdict: null, correct: false });
  }
}

// ---------- answers in the shape of the real API ----------

/** Repeatable noise, so a chart does not change shape on every refresh. */
function noise(a: number, b: number): number {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function checksOf(id: number, from: number, to: number, stepS: number): CheckPoint[] {
  const base = DEVICES.find((d) => d.id === id)!.base;
  const mine = downs.filter((d) => d.monitor === id);
  const points: CheckPoint[] = [];
  for (let slot = Math.ceil(from / (stepS * SEC)); slot * stepS * SEC <= to; slot++) {
    const t = slot * stepS * SEC;
    const isUp = !mine.some((d) => t >= d.start && (d.end === null || t < d.end));
    points.push({
      checked_at: iso(t),
      is_up: isUp,
      status_code: null,
      latency_ms: isUp ? Math.round((base + noise(id, slot % 9973) * base * 0.6) * 10) / 10 : null,
      error: isUp ? null : "No ping reply (3 packets lost)",
    });
  }
  return points;
}

function uptime(id: number, hours: number, now: number): number {
  const from = now - hours * HOUR;
  const lost = downs
    .filter((d) => d.monitor === id)
    .reduce((sum, d) => sum + Math.max(0, (d.end ?? now) - Math.max(d.start, from)), 0);
  return Math.round((1 - lost / (hours * HOUR)) * 10000) / 100;
}

function monitorOut(d: (typeof DEVICES)[number], now: number): Monitor {
  const recent = checksOf(d.id, now - 30 * CHECK_EVERY_S * SEC, now, CHECK_EVERY_S).slice(-30);
  const down = openDown(d.id);
  return {
    id: d.id,
    name: d.name,
    url: d.url,
    method: "GET",
    interval_seconds: CHECK_EVERY_S,
    expected_status: 200,
    timeout_seconds: 5,
    is_active: true,
    status: down ? "down" : "up",
    consecutive_failures: down ? 1 : 0,
    last_checked_at: recent.at(-1)?.checked_at ?? null,
    last_latency_ms: down ? null : d.base,
    last_status_code: null,
    last_error: down ? "No ping reply (3 packets lost)" : null,
    ssl_expires_at: null,
    created_at: iso(ago(24 * 7)),
    uptime_24h: uptime(d.id, 24, now),
    uptime_7d: uptime(d.id, 24 * 7, now),
    avg_latency_24h: Math.round(d.base * 1.3 * 10) / 10,
    recent_checks: recent,
  };
}

function incidentsOut(now: number, monitor?: number): Incident[] {
  return downs
    .filter((d) => monitor === undefined || d.monitor === monitor)
    .sort((a, b) => b.start - a.start)
    .map((d) => ({
      id: d.id,
      monitor_id: d.monitor,
      monitor_name: DEVICES.find((x) => x.id === d.monitor)!.name,
      started_at: iso(d.start),
      resolved_at: d.end === null ? null : iso(d.end),
      reason: "No ping reply (3 packets lost)",
      duration_seconds: ((d.end ?? now) - d.start) / SEC,
      ongoing: d.end === null,
    }));
}

function areasOut(): Area[] {
  return AREAS.map((a) => {
    const outage = openOutage(a.id);
    const info = outage && CAUSES[outage.cause];
    return {
      id: a.id,
      name: a.name,
      parent_id: a.parent_id,
      mains_monitor_id: a.mains,
      ups_monitor_id: a.ups,
      mains_status: openDown(a.mains) ? "down" : "up",
      ups_status: openDown(a.ups) ? "down" : "up",
      cause: outage?.cause ?? "ok",
      label: info?.label ?? "Normal",
      action: info?.action ?? "",
      action_bn: info?.action_bn ?? "",
      evidence: outage?.evidence ?? "",
      since: outage?.started_at ?? null,
    };
  });
}

const STATUS_PAGE = {
  id: 1,
  slug: "demo",
  title: "PingPulse BD Demo",
  description: "Simulated network. Not a real ISP.",
  monitor_ids: DEVICES.map((d) => d.id),
  created_at: iso(ago(24 * 7)),
};

export async function demoApi(path: string, init: RequestInit): Promise<unknown> {
  start();
  const now = Date.now();
  const url = new URL(path, "http://demo");
  const [, , resource, id, sub] = url.pathname.split("/"); // /api/<resource>/<id>/<sub>
  const method = init.method ?? "GET";

  if (method === "PATCH" && resource === "outages") {
    const outage = outages.find((o) => o.id === Number(id));
    if (outage) outage.confirmed_cause = JSON.parse(String(init.body)).confirmed_cause;
    return outage;
  }
  if (method !== "GET") throw new ApiError(403, "This is a demo, so changes are turned off. Run the project to use this.");

  if (resource === "monitors") {
    if (!id) return DEVICES.map((d) => monitorOut(d, now));
    if (id === "live") return DEVICES.map((d) => ({ id: d.id, name: d.name, status: openDown(d.id) ? "down" : "up" }));
    const device = DEVICES.find((d) => d.id === Number(id));
    if (!device) throw new ApiError(404, "Monitor not found");
    if (sub === "incidents") return incidentsOut(now, device.id);
    if (sub === "checks") {
      const hours = Number(url.searchParams.get("hours") ?? 24);
      return checksOf(device.id, now - hours * HOUR, now, Math.max(CHECK_EVERY_S, hours * 12));
    }
    return monitorOut(device, now);
  }
  if (resource === "incidents") {
    const ongoing = url.searchParams.get("ongoing");
    return incidentsOut(now)
      .filter((i) => ongoing === null || String(i.ongoing) === ongoing)
      .slice(0, Number(url.searchParams.get("limit") ?? 100));
  }
  if (resource === "areas") {
    if (id !== "live") return areasOut();
    return areasOut().map((a) => ({
      id: a.id,
      cause: a.cause,
      say: a.cause === "ok" ? `${a.name} is back to normal.` : `${a.name}. ${a.label}. ${a.action}.`,
    }));
  }
  if (resource === "outages") {
    if (id === "accuracy") {
      const confirmed = outages.filter((o) => o.confirmed_cause);
      return { confirmed: confirmed.length, correct: confirmed.filter((o) => o.confirmed_cause === o.cause).length };
    }
    return outages
      .map((o) => ({
        ...o,
        duration_seconds: ((o.resolved_at ? Date.parse(o.resolved_at) : now) - Date.parse(o.started_at)) / SEC,
      }))
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  }
  if (resource === "status-pages") return [STATUS_PAGE];
  if (resource === "public" && sub === STATUS_PAGE.slug) {
    const monitors = DEVICES.map((d) => monitorOut(d, now));
    const down = monitors.filter((m) => m.status === "down").length;
    return {
      ...STATUS_PAGE,
      overall: down === 0 ? "operational" : down === monitors.length ? "major_outage" : "partial_outage",
      monitors,
      active_incidents: incidentsOut(now).filter((i) => i.ongoing),
      generated_at: iso(now),
    };
  }
  if (resource === "settings")
    return {
      telegram_chat_id: "",
      telegram_bot_token_set: false,
      telegram_bot_token_source: null,
      telegram_bot_token_hint: "",
      alert_email: "",
      smtp_configured: false,
      failure_threshold: 1,
      admin_token_required: false,
    };
  throw new ApiError(404, "Not found");
}