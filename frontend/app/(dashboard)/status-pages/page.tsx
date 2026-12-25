"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Globe, Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Monitor, StatusPage } from "@/lib/types";
import { usePolling } from "@/lib/usePolling";
import { hostOf, slugify } from "@/lib/format";
import { PageHeader } from "@/components/PageHeader";
import { Modal } from "@/components/Modal";
import { StatusDot } from "@/components/StatusDot";
import { ErrorState, Spinner } from "@/components/ErrorState";

interface FormState {
  title: string;
  slug: string;
  description: string;
  monitor_ids: number[];
}

function StatusPageForm({
  open,
  onClose,
  initial,
  monitors,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial: StatusPage | null;
  monitors: Monitor[];
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>({ title: "", slug: "", description: "", monitor_ids: [] });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSlugTouched(Boolean(initial));
    setForm(
      initial
        ? { title: initial.title, slug: initial.slug, description: initial.description, monitor_ids: initial.monitor_ids }
        : { title: "", slug: "", description: "", monitor_ids: monitors.map((m) => m.id) }
    );
  }, [open, initial, monitors]);

  function toggle(id: number) {
    setForm((f) => ({
      ...f,
      monitor_ids: f.monitor_ids.includes(id) ? f.monitor_ids.filter((x) => x !== id) : [...f.monitor_ids, id],
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (initial) {
        await api(`/api/status-pages/${initial.id}`, { method: "PATCH", body: JSON.stringify(form) });
      } else {
        await api("/api/status-pages", { method: "POST", body: JSON.stringify(form) });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit status page" : "New status page"}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="sp-title">Title</label>
          <input
            id="sp-title"
            className="input"
            placeholder="e.g. DhakaNet ISP Status"
            value={form.title}
            required
            maxLength={100}
            onChange={(e) => {
              const title = e.target.value;
              setForm((f) => ({ ...f, title, slug: slugTouched ? f.slug : slugify(title) }));
            }}
          />
        </div>
        <div>
          <label className="label" htmlFor="sp-slug">Public URL</label>
          <div className="flex items-center overflow-hidden rounded-lg border border-white/10 bg-ink-950 focus-within:border-emerald-500/60">
            <span className="shrink-0 pl-3 font-mono text-xs text-zinc-600">/status/</span>
            <input
              id="sp-slug"
              className="w-full bg-transparent px-1 py-2 font-mono text-sm text-zinc-100 outline-none"
              placeholder="my-isp"
              value={form.slug}
              required
              minLength={3}
              onChange={(e) => {
                setSlugTouched(true);
                setForm((f) => ({ ...f, slug: slugify(e.target.value) }));
              }}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="sp-desc">Description (optional)</label>
          <textarea
            id="sp-desc"
            className="input min-h-[70px]"
            placeholder="Real-time status of our network and services."
            value={form.description}
            maxLength={1000}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </div>
        <div>
          <span className="label">Monitors shown on this page</span>
          {monitors.length === 0 ? (
            <p className="text-sm text-zinc-500">Add a monitor first from the dashboard.</p>
          ) : (
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-1">
              {monitors.map((m) => (
                <label key={m.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-emerald-500"
                    checked={form.monitor_ids.includes(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                  <StatusDot status={m.status} size="sm" />
                  <span className="text-sm text-zinc-200">{m.name}</span>
                  <span className="ml-auto truncate font-mono text-xs text-zinc-600">{hostOf(m.url)}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : initial ? "Save" : "Create page"}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function StatusPagesPage() {
  const pages = usePolling(() => api<StatusPage[]>("/api/status-pages"), 60000);
  const monitors = usePolling(() => api<Monitor[]>("/api/monitors"), 60000);
  const [editing, setEditing] = useState<StatusPage | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => setOrigin(window.location.origin), []);

  async function copy(page: StatusPage) {
    const url = `${window.location.origin}/status/${page.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(page.id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      window.prompt("Copy this link:", url);
    }
  }

  async function remove(page: StatusPage) {
    if (!window.confirm(`Delete status page "${page.title}"? The public link will stop working.`)) return;
    try {
      await api(`/api/status-pages/${page.id}`, { method: "DELETE" });
      void pages.refresh();
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : String(e));
    }
  }

  const monitorList = monitors.data ?? [];
  const nameOf = (id: number) => monitorList.find((m) => m.id === id);

  return (
    <>
      <PageHeader
        title="Public status pages"
        subtitle="Shareable pages your customers can check — no login needed. URLs of your endpoints are never shown."
        actions={
          <button
            className="btn-primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> New status page
          </button>
        }
      />

      {pages.loading && !pages.data ? (
        <Spinner />
      ) : pages.error && !pages.data ? (
        <ErrorState error={pages.error} onRetry={pages.refresh} />
      ) : (pages.data ?? []).length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-12 text-center">
          <Globe className="h-10 w-10 text-emerald-500/60" />
          <div className="font-medium text-zinc-200">No status pages yet</div>
          <p className="max-w-sm text-sm text-zinc-500">Create one and share the link with your customers on Facebook, your website, or SMS.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(pages.data ?? []).map((p) => (
            <div key={p.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-semibold text-zinc-100">{p.title}</h3>
                  <div className="truncate font-mono text-xs text-emerald-400/80">
                    {origin}/status/{p.slug}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    className="rounded-md p-1.5 text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
                    onClick={() => {
                      setEditing(p);
                      setFormOpen(true);
                    }}
                    aria-label="Edit"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button className="rounded-md p-1.5 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-300" onClick={() => remove(p)} aria-label="Delete">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {p.description && <p className="mt-2 line-clamp-2 text-sm text-zinc-500">{p.description}</p>}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {p.monitor_ids.length === 0 && <span className="text-xs text-zinc-600">No monitors selected</span>}
                {p.monitor_ids.map((id) => {
                  const m = nameOf(id);
                  return m ? (
                    <span key={id} className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.04] px-2 py-1 text-xs text-zinc-300">
                      <StatusDot status={m.status} size="sm" /> {m.name}
                    </span>
                  ) : null;
                })}
              </div>
              <div className="mt-4 flex gap-2 pt-1">
                <Link href={`/status/${p.slug}`} target="_blank" className="btn-secondary flex-1">
                  <ExternalLink className="h-4 w-4" /> Open
                </Link>
                <button className="btn-secondary flex-1" onClick={() => copy(p)}>
                  {copied === p.id ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  {copied === p.id ? "Copied" : "Copy link"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <StatusPageForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        initial={editing}
        monitors={monitorList}
        onSaved={() => void pages.refresh()}
      />
    </>
  );
}
