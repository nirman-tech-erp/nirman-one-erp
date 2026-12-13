"use client";
import { inr } from "./api";

export function Tag({ tone, children }: { tone: "ok" | "warn" | "bad" | "mute"; children: React.ReactNode }) {
  const tones = {
    ok: "bg-emerald-100 text-emerald-800",
    warn: "bg-amber-100 text-amber-800",
    bad: "bg-red-100 text-red-700",
    mute: "bg-stone-200 text-stone-600",
  } as const;
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-white rounded-xl border border-stone-200 ${className}`}>{children}</div>;
}

export function Code({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-mono text-xs uppercase tracking-widest text-stone-500">{children}</span>
  );
}

/** The signature element: purchase cost per square foot on a survey-tag amber chip. */
export function SqftTag({ value, size = "sm" }: { value: number | null; size?: "sm" | "lg" }) {
  if (!value) return <span className="text-stone-400 text-sm">—</span>; // no purchases yet
  return (
    <span
      className={`inline-flex items-baseline gap-1 bg-amber-400 text-stone-900 font-mono tabular-nums rounded ${
        size === "lg" ? "text-2xl font-bold px-3 py-1.5" : "text-sm font-semibold px-2 py-1"
      }`}
    >
      {inr(value)}
      <span className="text-xs font-sans font-medium opacity-70">/sqft</span>
    </span>
  );
}

/** "IN_TRANSIT" → "In transit", "RA_BILL" → "RA bill" */
export function statusLabel(s: string): string {
  const words = s.toLowerCase().split("_");
  return words
    .map((w, i) => (w === "ra" || w === "po" || w === "gst" ? w.toUpperCase() : i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export function statusTone(s: string): "ok" | "warn" | "bad" | "mute" {
  if (["APPROVED", "RECEIVED", "PAID", "PASS", "ACTIVE"].includes(s)) return "ok";
  if (["PENDING", "SUBMITTED", "IN_TRANSIT", "CERTIFIED", "PARTLY_PAID"].includes(s)) return "warn";
  if (["REJECTED", "REVERSED", "FAIL", "CANCELLED"].includes(s)) return "bad";
  return "mute";
}
