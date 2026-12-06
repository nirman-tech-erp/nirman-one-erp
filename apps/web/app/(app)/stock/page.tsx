"use client";
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { Card } from "@/lib/ui";

interface Row { stockItemId: string; name: string; unit: string; minLevel: string | null; siteName: string; onHand: number; low: boolean; }

export default function StockPage() {
  const [items, setItems] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ items: Row[] }>("/stock/ledger").then((r) => setItems(r.items)).catch((e) => setError((e as Error).message));
  }, []);
  const lowCount = items?.filter((i) => i.low).length ?? 0;
  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">Inventory / Stock</h1>
        <p className="text-sm text-stone-500 mt-0.5">Per-site ledger — MRN in, Issue Slip out.</p>
      </div>
      {lowCount > 0 && (
        <div className="mb-3 flex items-center gap-2 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl px-3 py-2 text-sm">
          <AlertTriangle size={16} /> {lowCount} item{lowCount > 1 ? "s" : ""} below minimum level
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {items && items.length === 0 && <Card className="p-6 text-sm text-stone-500">No stock movements yet — receive an MRN against a PO.</Card>}
      <div className="space-y-3">
        {items?.map((s) => (
          <Card key={`${s.stockItemId}-${s.siteName}`} className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">{s.name}</div>
              <div className="text-xs text-stone-400">{s.siteName}{s.minLevel ? ` · min ${Number(s.minLevel)} ${s.unit}` : ""}</div>
            </div>
            <div className={`font-mono tabular-nums text-sm font-semibold ${s.low ? "text-red-600" : ""}`}>
              {s.onHand} {s.unit}
              {s.low && <span className="block text-right text-xs font-sans font-medium">low</span>}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
