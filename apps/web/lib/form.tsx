"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Card } from "./ui";

/** Shared look for every entry form in the app. */
export const inputCls = "w-full border border-stone-300 rounded-lg px-3 py-2 text-sm bg-white";

export const today = () => new Date().toISOString().slice(0, 10);

/** The dark "+ Add …" button at the top right of a page. */
export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className="shrink-0 inline-flex items-center gap-1.5 bg-stone-900 text-white text-sm font-medium px-3 py-2 rounded-lg hover:bg-stone-700">
      <Plus size={16} /> {label}
    </button>
  );
}

/** A smaller outlined button, for secondary actions on a row or page. */
export function SmallButton({ children, onClick, disabled, primary }: {
  children: React.ReactNode; onClick: () => void; disabled?: boolean; primary?: boolean;
}) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`text-sm px-3 py-1.5 rounded-lg disabled:opacity-50 ${
        primary
          ? "bg-stone-900 text-white font-medium hover:bg-stone-700"
          : "text-stone-700 border border-stone-300 hover:bg-stone-50"
      }`}>
      {children}
    </button>
  );
}

export function Field({ label, hint, children, wide }: {
  label: string; hint?: string; children: React.ReactNode; wide?: boolean;
}) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block text-xs font-medium text-stone-600 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-stone-400 mt-0.5">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, options, placeholder }: {
  value: string; onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>; placeholder?: string;
}) {
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      {/* a list with a default (no placeholder given) never offers "nothing" */}
      {(placeholder !== undefined || value === "") && <option value="">{placeholder ?? "Choose…"}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/**
 * The amber-edged panel an entry form sits in. `onSave` either returns an
 * error message to show (a check failed) or nothing; a thrown error from the
 * server is shown the same way. On success the panel calls `onDone`.
 */
export function FormPanel({ title, saveLabel, onSave, onCancel, onDone, children, note }: {
  title: string;
  saveLabel: string;
  onSave: () => Promise<string | void>;
  onCancel: () => void;
  onDone: () => void;
  children: React.ReactNode;
  note?: string;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setError("");
    setBusy(true);
    try {
      const problem = await onSave();
      if (problem) setError(problem);
      else onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 mb-4 border-l-4 border-l-amber-400 rounded-l-none">
      <div className="flex items-center justify-between mb-3">
        <div className="font-semibold">{title}</div>
        <button onClick={onCancel} className="text-stone-400 hover:text-stone-700" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">{children}</div>
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button onClick={save} disabled={busy}
          className="bg-stone-900 text-white text-sm font-medium px-4 py-2 rounded-lg disabled:opacity-50">
          {busy ? "Saving…" : saveLabel}
        </button>
        <button onClick={onCancel} className="text-sm px-4 py-2 rounded-lg text-stone-600 hover:bg-stone-100">Cancel</button>
      </div>
      {note && <p className="text-xs text-stone-500 mt-3">{note}</p>}
    </Card>
  );
}

/** A one-off key so a double-tapped Save never creates the same order twice. */
export const idemKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID() // only on https or localhost
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Numbers typed into a text box: "" → undefined, "1,200" → 1200. */
export const num = (s: string): number | undefined => {
  const n = Number(s.replace(/,/g, "").trim());
  return s.trim() === "" || !Number.isFinite(n) ? undefined : n;
};

/** A green "Saved" line that fades after a few seconds. */
export function useFlash(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState("");
  return [msg, (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 4000); }];
}

export function Flash({ msg }: { msg: string }) {
  if (!msg) return null;
  return <div className="mb-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3 py-2 text-sm">{msg}</div>;
}

/** Page heading with an optional action on the right. */
export function PageHead({ title, sub, action }: { title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-stone-500 mt-0.5">{sub}</p>
      </div>
      {action}
    </div>
  );
}
