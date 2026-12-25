"use client";

import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { api, ApiError } from "@/lib/api";
import type { Monitor, MonitorInput } from "@/lib/types";

const INTERVALS = [
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
  { value: 120, label: "2 minutes" },
  { value: 300, label: "5 minutes" },
  { value: 600, label: "10 minutes" },
  { value: 900, label: "15 minutes" },
  { value: 1800, label: "30 minutes" },
  { value: 3600, label: "1 hour" },
];

const EMPTY: MonitorInput = {
  name: "",
  url: "https://",
  method: "GET",
  interval_seconds: 60,
  expected_status: 200,
  timeout_seconds: 10,
};

export function MonitorFormModal({
  open,
  onClose,
  initial,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Monitor | null;
  onSaved: (monitor: Monitor) => void;
}) {
  const [form, setForm] = useState<MonitorInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      initial
        ? {
            name: initial.name,
            url: initial.url,
            method: initial.method,
            interval_seconds: initial.interval_seconds,
            expected_status: initial.expected_status,
            timeout_seconds: initial.timeout_seconds,
          }
        : EMPTY
    );
  }, [open, initial]);

  const set = <K extends keyof MonitorInput>(key: K, value: MonitorInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.timeout_seconds >= form.interval_seconds) {
      setError("Timeout must be shorter than the check interval.");
      return;
    }
    setSaving(true);
    try {
      const saved = initial
        ? await api<Monitor>(`/api/monitors/${initial.id}`, { method: "PATCH", body: JSON.stringify(form) })
        : await api<Monitor>("/api/monitors", { method: "POST", body: JSON.stringify(form) });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  const isHttp = !/^(ping|tcp):/i.test(form.url.trim()); // ping and TCP have no method or status code

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit monitor" : "Add monitor"}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="m-name">Name</label>
          <input
            id="m-name"
            className="input"
            placeholder="e.g. My Shop Homepage"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            required
            maxLength={100}
          />
        </div>
        <div>
          <label className="label" htmlFor="m-url">Target</label>
          <input
            id="m-url"
            className="input font-mono"
            placeholder="https://example.com.bd/health"
            value={form.url}
            onChange={(e) => set("url", e.target.value)}
            required
          />
          <p className="mt-1.5 text-xs text-zinc-500">
            Website <span className="font-mono">https://…</span>, router <span className="font-mono">ping://10.0.0.1</span>, or
            port <span className="font-mono">tcp://10.0.0.1:22</span>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="m-interval">Check every</label>
            <select
              id="m-interval"
              className="input"
              value={form.interval_seconds}
              onChange={(e) => set("interval_seconds", Number(e.target.value))}
            >
              {INTERVALS.map((i) => (
                <option key={i.value} value={i.value}>{i.label}</option>
              ))}
            </select>
          </div>
          {isHttp && (
            <>
              <div>
                <label className="label" htmlFor="m-method">Method</label>
                <select
                  id="m-method"
                  className="input"
                  value={form.method}
                  onChange={(e) => set("method", e.target.value as "GET" | "HEAD")}
                >
                  <option value="GET">GET</option>
                  <option value="HEAD">HEAD</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="m-status">Expected status</label>
                <input
                  id="m-status"
                  type="number"
                  className="input font-mono"
                  min={100}
                  max={599}
                  value={form.expected_status}
                  onChange={(e) => set("expected_status", Number(e.target.value))}
                  required
                />
              </div>
            </>
          )}
          <div>
            <label className="label" htmlFor="m-timeout">Timeout (sec)</label>
            <input
              id="m-timeout"
              type="number"
              className="input font-mono"
              min={1}
              max={60}
              value={form.timeout_seconds}
              onChange={(e) => set("timeout_seconds", Number(e.target.value))}
              required
            />
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving…" : initial ? "Save changes" : "Start monitoring"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
