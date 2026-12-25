"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Mail, Send, XCircle } from "lucide-react";
import { api, ApiError, API_URL, DEMO, getAdminToken, setAdminToken } from "@/lib/api";
import type { AppSettings, TestAlertResult } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { Spinner } from "@/components/ErrorState";

function TelegramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M21.94 4.3 18.7 19.6c-.24 1.08-.88 1.35-1.79.84l-4.94-3.64-2.38 2.3c-.26.26-.48.48-.99.48l.35-5.03 9.15-8.27c.4-.35-.09-.55-.62-.2L6.17 13.2l-4.87-1.52c-1.06-.33-1.08-1.06.22-1.57L20.55 2.8c.88-.32 1.65.2 1.39 1.5Z" />
    </svg>
  );
}

function Result({ ok, text }: { ok: boolean; text: string }) {
  return (
    <div className={`flex items-start gap-2 text-sm ${ok ? "text-emerald-300" : "text-rose-300"}`}>
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
      <span>{text}</span>
    </div>
  );
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [chatId, setChatId] = useState("");
  const [botToken, setBotToken] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestAlertResult | null>(null);
  const [tokenMsg, setTokenMsg] = useState<string | null>(null);

  async function load() {
    try {
      const s = await api<AppSettings>("/api/settings");
      setSettings(s);
      setChatId(s.telegram_chat_id);
      setEmail(s.alert_email);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e : new ApiError(0, String(e)));
    }
  }

  useEffect(() => {
    setToken(getAdminToken());
    void load();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);
    try {
      const body: Record<string, string> = { telegram_chat_id: chatId.trim(), alert_email: email.trim() };
      if (botToken.trim()) body.telegram_bot_token = botToken.trim();
      const s = await api<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(body) });
      setSettings(s);
      setBotToken("");
      setSaveMsg({ ok: true, text: "Settings saved." });
    } catch (err) {
      setSaveMsg({ ok: false, text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  async function clearDashboardToken() {
    try {
      const s = await api<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify({ telegram_bot_token: "" }) });
      setSettings(s);
      setSaveMsg({ ok: true, text: "Dashboard bot token removed." });
    } catch (err) {
      setSaveMsg({ ok: false, text: err instanceof ApiError ? err.message : String(err) });
    }
  }

  async function sendTest() {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api<TestAlertResult>("/api/settings/test-alert", { method: "POST" }));
    } catch (err) {
      const text = err instanceof ApiError ? err.message : String(err);
      setTestResult({ telegram: { ok: false, detail: text }, email: { ok: false, detail: text } });
    } finally {
      setTesting(false);
    }
  }

  function saveAdminToken(e: React.FormEvent) {
    e.preventDefault();
    setAdminToken(token.trim());
    setTokenMsg(token.trim() ? "Token saved in this browser." : "Token cleared.");
    void load();
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Alert channels and dashboard access." />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <form onSubmit={save} className="card space-y-4 p-5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                <TelegramIcon className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Telegram alerts</h2>
                <p className="text-xs text-zinc-500">
                  Alert after {settings?.failure_threshold ?? 2} failed checks in a row, plus a &quot;Recovered&quot; message.
                </p>
              </div>
            </div>

            {loadError && !settings ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                {loadError.message}
              </div>
            ) : !settings ? (
              <Spinner />
            ) : (
              <>
                <div>
                  <label className="label" htmlFor="bot-token">Bot token</label>
                  <input
                    id="bot-token"
                    type="password"
                    autoComplete="off"
                    className="input font-mono"
                    placeholder={
                      settings.telegram_bot_token_set
                        ? `${settings.telegram_bot_token_hint} (set via ${settings.telegram_bot_token_source === "env" ? ".env" : "dashboard"}) — leave blank to keep`
                        : "123456789:AAH... from @BotFather"
                    }
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                  />
                  <p className="mt-1.5 text-xs text-zinc-600">
                    Recommended: put it in <code className="text-zinc-400">TELEGRAM_BOT_TOKEN</code> in the backend .env instead. Values saved here are stored in the database.
                    {settings.telegram_bot_token_source === "dashboard" && (
                      <>
                        {" "}
                        <button type="button" onClick={clearDashboardToken} className="text-rose-400 hover:underline">
                          Remove dashboard token
                        </button>
                      </>
                    )}
                  </p>
                </div>
                <div>
                  <label className="label" htmlFor="chat-id">Chat ID</label>
                  <input
                    id="chat-id"
                    className="input font-mono"
                    placeholder="e.g. 123456789 or -1001234567890 for a group"
                    value={chatId}
                    onChange={(e) => setChatId(e.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="email">
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="h-3 w-3" /> Alert email (optional)
                    </span>
                  </label>
                  <input
                    id="email"
                    type="email"
                    className="input"
                    placeholder="ops@yourcompany.com.bd"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <p className="mt-1.5 text-xs text-zinc-600">
                    {settings.smtp_configured ? "SMTP is configured on the server." : "Needs SMTP_* variables in the backend .env to actually send."}
                  </p>
                </div>

                {saveMsg && <Result ok={saveMsg.ok} text={saveMsg.text} />}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="submit" className="btn-primary" disabled={saving}>
                    {saving ? "Saving…" : "Save settings"}
                  </button>
                  <button type="button" className="btn-secondary" onClick={sendTest} disabled={testing}>
                    <Send className="h-4 w-4" /> {testing ? "Sending…" : "Send test alert"}
                  </button>
                </div>

                {testResult && (
                  <div className="space-y-2 rounded-lg border border-white/[0.06] bg-ink-950 p-3">
                    <Result ok={testResult.telegram.ok} text={`Telegram: ${testResult.telegram.detail}`} />
                    <Result ok={testResult.email.ok} text={`Email: ${testResult.email.detail}`} />
                  </div>
                )}
              </>
            )}
          </form>

          <form onSubmit={saveAdminToken} className="card space-y-4 p-5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                <KeyRound className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Dashboard access token</h2>
                <p className="text-xs text-zinc-500">
                  {settings?.admin_token_required
                    ? "This server requires a token."
                    : loadError?.status === 401
                      ? "This server requires a token — enter it below."
                      : "Only needed if ADMIN_TOKEN is set on the backend."}
                </p>
              </div>
            </div>
            <input
              type="password"
              autoComplete="off"
              className="input font-mono"
              placeholder="Same value as ADMIN_TOKEN in the backend .env"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            {tokenMsg && <p className="text-xs text-emerald-400">{tokenMsg}</p>}
            <button type="submit" className="btn-secondary">Save token in this browser</button>
          </form>
        </div>

        <div className="lg:col-span-2">
          <div className="card space-y-4 p-5 text-sm">
            <h3 className="font-semibold text-zinc-100">Telegram setup in 2 minutes</h3>
            <ol className="list-decimal space-y-3 pl-4 text-zinc-400">
              <li>
                Open Telegram, search <b className="text-zinc-200">@BotFather</b>, send <code className="text-emerald-400">/newbot</code> and follow the steps. Copy the token it gives you.
              </li>
              <li>
                Open your new bot and press <b className="text-zinc-200">Start</b> (bots can&apos;t message you until you do).
              </li>
              <li>
                Get your chat ID: message <b className="text-zinc-200">@userinfobot</b>, it replies with your numeric ID. For a group, add your bot to the group and use the group ID (starts with <code>-100</code>).
              </li>
              <li>Paste both here, press Save, then <b className="text-zinc-200">Send test alert</b>.</li>
            </ol>
            <div className="border-t border-white/[0.06] pt-3 text-xs text-zinc-600">
              API endpoint: <span className="font-mono text-zinc-500">{DEMO ? "none (demo)" : API_URL}</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
