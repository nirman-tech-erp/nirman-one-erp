"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, inrShort } from "@/lib/api";
import { Card, Code, SqftTag } from "@/lib/ui";

interface Rollup {
  projectId: string;
  name: string;
  builtAreaSqFt: number;
  account: { billed: number; collected: number };
  inventory: { stockValue: number };
  order: { purchaseTotal: number; costPerSqFt: number | null };
  expense: { approvedTotal: number; pendingCount: number };
}

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const [r, setR] = useState<Rollup | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Rollup>(`/projects/${id}/rollup`)
      .then(setR)
      .catch((e) => setError((e as Error).message));
  }, [id]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!r) return <p className="text-sm text-stone-400">Loading…</p>;

  return (
    <div>
      <Link href="/projects" className="text-sm text-stone-500 hover:underline">← All projects</Link>
      <h1 className="text-xl font-bold tracking-tight mt-2">{r.name}</h1>
      <p className="text-sm text-stone-500 font-mono tabular-nums">
        {r.builtAreaSqFt.toLocaleString("en-IN")} sqft
      </p>

      <div className="mt-3">
        <Link href={`/projects/${id}/planning`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-900 bg-white border border-stone-200 rounded-lg px-3 py-1.5 hover:bg-stone-50">
          Planning — schedule, look-ahead, materials →
        </Link>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <SqftTag value={r.order.costPerSqFt} size="lg" />
        <div className="text-xs text-stone-500 leading-snug">
          purchase cost per sqft<br />live from approved purchase orders
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Card className="p-3">
          <Code>Account</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.account.billed)}</div>
          <div className="text-xs text-stone-500">billed · {inrShort(r.account.collected)} collected</div>
        </Card>
        <Card className="p-3">
          <Code>Inventory</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.inventory.stockValue)}</div>
          <div className="text-xs text-stone-500">stock on site</div>
        </Card>
        <Card className="p-3">
          <Code>Order</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.order.purchaseTotal)}</div>
          <div className="text-xs text-stone-500">committed purchases</div>
        </Card>
        <Card className="p-3">
          <Code>Expense</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.expense.approvedTotal)}</div>
          <div className="text-xs text-stone-500">
            {r.expense.pendingCount > 0 ? `${r.expense.pendingCount} awaiting approval` : "all approved"}
          </div>
        </Card>
      </div>
    </div>
  );
}
