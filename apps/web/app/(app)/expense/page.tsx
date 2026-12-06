"use client";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { api, inr } from "@/lib/api";
import { Card, Code, Tag, statusTone } from "@/lib/ui";

interface Exp {
  id: string;
  refNo: string;
  description: string;
  amount: number;
  status: string;
  project: string;
  lastActor: string | null;
}

export default function ExpensePage() {
  const [items, setItems] = useState<Exp[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    api<{ items: Exp[] }>("/expenses")
      .then((r) => setItems(r.items))
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  async function approve(id: string) {
    setNotice("");
    try {
      await api(`/expenses/${id}/approve`, { method: "POST" });
      load();
    } catch (e) {
      setNotice((e as Error).message); // e.g. the Owner-threshold rule (FR-FND-06)
    }
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">Expense</h1>
        <p className="text-sm text-stone-500 mt-0.5">
          Cost-coded · every approval and reversal is attributed — no anonymous actions.
        </p>
      </div>
      {notice && (
        <div className="mb-3 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl px-3 py-2 text-sm">
          {notice}
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {items && items.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">No expenses yet — capture one from the field app or API.</Card>
      )}
      <div className="space-y-3">
        {items?.map((e) => (
          <Card key={e.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-medium">{e.description}</div>
                <div className="text-xs text-stone-500 mt-0.5">
                  {e.project} · <Code>{e.refNo}</Code>
                </div>
              </div>
              <div className="font-mono tabular-nums font-semibold whitespace-nowrap">{inr(e.amount)}</div>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              {e.status === "APPROVED" ? (
                <span className="flex items-center gap-1 text-emerald-700 text-xs">
                  <CheckCircle2 size={14} /> Approved{e.lastActor ? ` · ${e.lastActor}` : ""}
                </span>
              ) : e.status === "PENDING" ? (
                <span className="flex items-center gap-1 text-amber-700 text-xs">
                  <Clock size={14} /> Pending
                </span>
              ) : (
                <Tag tone={statusTone(e.status)}>{e.status}{e.lastActor ? ` · ${e.lastActor}` : ""}</Tag>
              )}
              {e.status === "PENDING" && (
                <button
                  onClick={() => approve(e.id)}
                  className="bg-stone-900 text-white text-sm font-medium px-3 py-1.5 rounded-lg hover:bg-stone-700"
                >
                  Approve
                </button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
