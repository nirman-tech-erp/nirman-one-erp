"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, inrShort } from "@/lib/api";
import { Card, SqftTag } from "@/lib/ui";

interface Row {
  projectId: string;
  code: string;
  name: string;
  account: { billed: number; collected: number };
  inventory: { stockValue: number };
  order: { purchaseTotal: number; costPerSqFt: number | null };
  expense: { approvedTotal: number; pendingCount: number };
}

export default function ProjectsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ items: Row[] }>("/reports/portfolio")
      .then((r) => setRows(r.items))
      .catch((e) => setError((e as Error).message));
  }, []);

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">Projects</h1>
        <p className="text-sm text-stone-500 mt-0.5">
          Portfolio rollup — every number is live from purchases, stock, invoices, and expenses.
        </p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!rows && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">
          No projects yet. Create one from the API or convert a lead — this table fills itself.
        </Card>
      )}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="min-w-full text-sm bg-white rounded-xl border border-stone-200 overflow-hidden">
            <thead>
              <tr className="text-left text-stone-500 border-b border-stone-200">
                <th className="py-2.5 px-3 font-medium">Project</th>
                <th className="py-2.5 px-3 font-medium">Account</th>
                <th className="py-2.5 px-3 font-medium">Inventory</th>
                <th className="py-2.5 px-3 font-medium">Order</th>
                <th className="py-2.5 px-3 font-medium">Expense</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {rows.map((r) => (
                <tr key={r.projectId} className="border-b border-stone-100 last:border-0 hover:bg-stone-50">
                  <td className="py-2.5 px-3 font-sans">
                    <Link href={`/projects/${r.projectId}`} className="font-medium text-stone-900 hover:underline">
                      {r.name}
                    </Link>
                    <div className="font-mono text-xs text-stone-400">{r.code}</div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {inrShort(r.account.billed)}
                    <span className="font-sans text-xs text-stone-400"> billed</span>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{inrShort(r.inventory.stockValue)}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {inrShort(r.order.purchaseTotal)}{" "}
                    <SqftTag value={r.order.costPerSqFt} />
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {inrShort(r.expense.approvedTotal)}
                    {r.expense.pendingCount > 0 && (
                      <span className="font-sans text-xs text-red-600"> · {r.expense.pendingCount} pending</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
