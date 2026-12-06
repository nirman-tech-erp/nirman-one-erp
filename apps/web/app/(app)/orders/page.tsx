"use client";
import { useEffect, useState } from "react";
import { api, inrShort } from "@/lib/api";
import { Card, Code, Tag, statusTone } from "@/lib/ui";

interface Po { id: string; refNo: string; status: string; vendor: string; project: string; total: number; }

export default function OrdersPage() {
  const [items, setItems] = useState<Po[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ items: Po[] }>("/purchase-orders").then((r) => setItems(r.items)).catch((e) => setError((e as Error).message));
  }, []);
  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">Order / Purchase</h1>
        <p className="text-sm text-stone-500 mt-0.5">Cost per unit on every line — rolls up to ₹/sqft per project.</p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {items && items.length === 0 && <Card className="p-6 text-sm text-stone-500">No purchase orders yet.</Card>}
      <div className="space-y-3">
        {items?.map((po) => (
          <Card key={po.id} className="p-4 flex items-start justify-between gap-3">
            <div>
              <Code>{po.refNo}</Code>
              <div className="font-semibold mt-0.5">{po.vendor}</div>
              <div className="text-sm text-stone-500">{po.project}</div>
            </div>
            <div className="text-right">
              <div className="font-mono tabular-nums font-semibold">{inrShort(po.total)}</div>
              <Tag tone={statusTone(po.status)}>{po.status}</Tag>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
