"use client";
import { useEffect, useState } from "react";
import { api, inr, inrShort } from "@/lib/api";
import { Card, Code, Tag, statusTone } from "@/lib/ui";

interface TB { rows: Array<{ code: string; name: string; type: string; debit: number; credit: number }>; totals: { debit: number; credit: number }; balanced: boolean; }
interface Inv { id: string; refNo: string; type: string; status: string; total: number; retentionAmt: number | null; project: string; }

export default function AccountsPage() {
  const [tb, setTb] = useState<TB | null>(null);
  const [invoices, setInvoices] = useState<Inv[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<TB>("/accounts/trial-balance").then(setTb).catch((e) => setError((e as Error).message));
    api<{ items: Inv[] }>("/invoices").then((r) => setInvoices(r.items)).catch(() => {});
  }, []);
  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Accounts</h1>
          <p className="text-sm text-stone-500 mt-0.5">One double-entry ledger — GST invoices, RA bills, TDS.</p>
        </div>
        {tb && (
          <Tag tone={tb.balanced ? "ok" : "bad"}>{tb.balanced ? "Books balanced" : "OUT OF BALANCE"}</Tag>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {tb && tb.rows.length > 0 && (
        <Card className="p-4 mb-4">
          <Code>Trial balance</Code>
          <div className="mt-2 divide-y divide-stone-100">
            {tb.rows.map((r) => (
              <div key={r.code} className="py-1.5 flex items-center justify-between gap-2 text-sm">
                <span className="text-stone-700"><span className="font-mono text-xs text-stone-400">{r.code}</span> {r.name}</span>
                <span className="font-mono tabular-nums">
                  {r.debit > 0 ? `Dr ${inrShort(r.debit)}` : ""}{r.debit > 0 && r.credit > 0 ? " · " : ""}{r.credit > 0 ? `Cr ${inrShort(r.credit)}` : ""}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-2 pt-2 border-t border-stone-200 flex justify-between text-sm font-mono tabular-nums font-semibold">
            <span>Dr {inr(tb.totals.debit)}</span>
            <span>Cr {inr(tb.totals.credit)}</span>
          </div>
        </Card>
      )}
      {invoices && invoices.length > 0 && (
        <div className="space-y-3">
          {invoices.map((i) => (
            <Card key={i.id} className="p-4 flex items-start justify-between gap-3">
              <div>
                <Code>{i.refNo}{i.type === "RA_BILL" ? " · RA bill" : ""}</Code>
                <div className="font-semibold mt-0.5">{i.project}</div>
                {i.retentionAmt != null && i.retentionAmt > 0 && (
                  <div className="text-xs text-stone-500">retention withheld {inrShort(i.retentionAmt)}</div>
                )}
              </div>
              <div className="text-right">
                <div className="font-mono tabular-nums font-semibold">{inrShort(i.total)}</div>
                <Tag tone={statusTone(i.status)}>{i.status}</Tag>
              </div>
            </Card>
          ))}
        </div>
      )}
      {tb && tb.rows.length === 0 && <Card className="p-6 text-sm text-stone-500">No journal entries yet — issue an invoice or approve an expense.</Card>}
    </div>
  );
}
