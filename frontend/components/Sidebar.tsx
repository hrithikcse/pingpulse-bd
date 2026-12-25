"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, AlertOctagon, Globe, LayoutDashboard, MapPin, Settings, Volume2, Mic } from "lucide-react";
import { DEMO } from "@/lib/api";
import { useSoundAlertPrefs, testAlertNow } from "@/lib/useSoundAlerts";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/areas", label: "Areas", icon: MapPin },
  { href: "/incidents", label: "Incidents", icon: AlertOctagon },
  { href: "/status-pages", label: "Status Pages", icon: Globe },
  // the demo has no backend, so there is nothing to set up
  ...(DEMO ? [] : [{ href: "/settings", label: "Settings", icon: Settings }]),
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/" || pathname.startsWith("/monitors");
  return pathname.startsWith(href);
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-500/30">
        <Activity className="h-4 w-4 text-emerald-400" />
      </span>
      <span className="text-sm font-semibold tracking-tight text-zinc-100">
        PingPulse <span className="text-emerald-400">BD</span>
      </span>
    </Link>
  );
}

function SwitchRow({
  icon: Icon,
  label,
  checked,
  onChange,
}: {
  icon: typeof Volume2;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs text-zinc-400 transition hover:bg-white/[0.03] hover:text-zinc-200"
    >
      <span className="flex items-center gap-2">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </span>
      <span
        className={clsx(
          "relative h-5 w-9 shrink-0 rounded-full transition",
          checked ? "bg-emerald-500/80" : "bg-white/10"
        )}
      >
        <span
          className={clsx(
            "absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5"
          )}
        />
      </span>
    </button>
  );
}

function AlertSwitches() {
  const { sound, voice, setSound, setVoice } = useSoundAlertPrefs();
  return (
    <div className="mt-2 space-y-0.5 border-t border-white/[0.06] pt-2">
      <SwitchRow icon={Volume2} label="Sound alerts" checked={sound} onChange={setSound} />
      <SwitchRow icon={Mic} label="Voice alerts" checked={voice} onChange={setVoice} />
      <button
        type="button"
        onClick={testAlertNow}
        className="mt-1 w-full rounded-lg px-3 py-1.5 text-center text-[11px] font-medium text-emerald-400 transition hover:bg-emerald-500/10"
      >
        🔊 Test sound now
      </button>
    </div>
  );
}

/** Compact version for the phone header, where the sidebar is hidden. */
function MobileAlertSwitches() {
  const { sound, voice, setSound, setVoice } = useSoundAlertPrefs();
  const items = [
    { icon: Volume2, label: "Sound alerts", checked: sound, onChange: setSound },
    { icon: Mic, label: "Voice alerts", checked: voice, onChange: setVoice },
  ];
  return (
    <div className="flex gap-1.5">
      {items.map(({ icon: Icon, label, checked, onChange }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          aria-pressed={checked}
          onClick={() => onChange(!checked)}
          className={clsx(
            "flex h-9 w-9 items-center justify-center rounded-lg ring-1 transition",
            checked ? "bg-emerald-500/15 text-emerald-400 ring-emerald-500/30" : "text-zinc-500 ring-white/10"
          )}
        >
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  return (
    <>
      {/* Desktop */}
      <aside className="fixed inset-y-0 left-0 hidden w-56 flex-col border-r border-white/[0.06] bg-ink-950/80 px-3 py-5 backdrop-blur lg:flex">
        <div className="px-2">
          <Logo />
        </div>
        <nav className="mt-8 flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                isActive(pathname, href)
                  ? "bg-white/[0.06] text-zinc-100"
                  : "text-zinc-500 hover:bg-white/[0.03] hover:text-zinc-200"
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
            </Link>
          ))}
        </nav>
        <AlertSwitches />
        <div className="mt-auto px-3 text-[11px] leading-relaxed text-zinc-600">
          Uptime monitoring for Bangladeshi ISPs, shops & developers.
        </div>
      </aside>

      {/* Mobile */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-ink-950/90 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Logo />
          <MobileAlertSwitches />
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs",
                isActive(pathname, href) ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </Link>
          ))}
        </nav>
      </header>
    </>
  );
}