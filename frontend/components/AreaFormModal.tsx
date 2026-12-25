"use client";

import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { api, ApiError } from "@/lib/api";
import type { Area, AreaInput, Monitor } from "@/lib/types";

const EMPTY: AreaInput = { name: "", parent_id: null, mains_monitor_id: null, ups_monitor_id: null };

export function AreaFormModal({
  open,
  onClose,
  initial,
  areas,
  monitors,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial: Area | null;
  areas: Area[];
  monitors: Monitor[];
  onSaved: () => void;
}) {
  const [form, setForm] = useState<AreaInput>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(
      initial
        ? {
            name: initial.name,
            parent_id: initial.parent_id,
            mains_monitor_id: initial.mains_monitor_id,
            ups_monitor_id: initial.ups_monitor_id,
          }
        : EMPTY
    );
  }, [open, initial]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api(initial ? `/api/areas/${initial.id}` : "/api/areas", {
        method: initial ? "PUT" : "POST",
        body: JSON.stringify(form),
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  const select = (
    key: "parent_id" | "mains_monitor_id" | "ups_monitor_id",
    label: string,
    none: string,
    options: { id: number; name: string }[]
  ) => (
    <div>
      <label className="label" htmlFor={`a-${key}`}>{label}</label>
      <select
        id={`a-${key}`}
        className="input"
        value={form[key] ?? ""}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value ? Number(e.target.value) : null }))}
      >
        <option value="">{none}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit area" : "Add area"}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="a-name">Area name</label>
          <input
            id="a-name"
            className="input"
            placeholder="e.g. Mirpur 10"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            required
            maxLength={100}
          />
        </div>
        {select("mains_monitor_id", "Device without UPS", "Choose a monitor", monitors)}
        {select("ups_monitor_id", "Device on UPS", "Choose a monitor", monitors)}
        {select("parent_id", "Line comes from", "Main office directly", areas.filter((a) => a.id !== initial?.id))}
        <p className="text-xs text-zinc-500">
          Add both devices as monitors on the Dashboard first, for example <span className="font-mono">ping://10.0.0.5</span>.
        </p>
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Save area"}</button>
        </div>
      </form>
    </Modal>
  );
}
