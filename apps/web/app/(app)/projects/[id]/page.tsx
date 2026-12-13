"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, inrShort } from "@/lib/api";
import { Card, Code, SqftTag } from "@/lib/ui";
import { SiteDiary } from "@/lib/diary";
import { isOwner, useMe } from "@/lib/me";
import { Field, Flash, FormPanel, SmallButton, inputCls, num, useFlash } from "@/lib/form";

interface Detail { name: string; clientName: string | null; city: string | null; builtAreaSqFt: number; contractValue?: number | null }

function EditProject({ id, onDone, onCancel }: { id: string; onDone: () => void; onCancel: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [f, setF] = useState({ name: "", client: "", city: "", area: "", value: "" });
  useEffect(() => {
    api<Detail>(`/projects/${id}`).then((p) => {
      setD(p);
      setF({ name: p.name, client: p.clientName ?? "", city: p.city ?? "", area: String(p.builtAreaSqFt),
             value: p.contractValue != null ? String(p.contractValue) : "" });
    }).catch(() => {});
  }, [id]);
  if (!d) return null;
  return (
    <FormPanel title="Edit project" saveLabel="Save" onCancel={onCancel} onDone={onDone}
      onSave={async () => {
        if (f.name.trim().length < 2) return "Enter the project name.";
        const a = num(f.area);
        if (!a || a <= 0) return "Enter the built-up area in sqft.";
        const v = num(f.value);
        await api(`/projects/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: f.name.trim(), clientName: f.client.trim(), city: f.city.trim(),
                                 builtAreaSqFt: a, contractValue: v && v > 0 ? v : null }),
        });
      }}>
      <Field label="Project name" wide><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Client"><input className={inputCls} value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} /></Field>
      <Field label="City"><input className={inputCls} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
      <Field label="Built-up area (sqft)"><input className={inputCls} inputMode="numeric" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></Field>
      <Field label="Contract value (₹)"><input className={inputCls} inputMode="numeric" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
    </FormPanel>
  );
}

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
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<Rollup>(`/projects/${id}/rollup`)
      .then(setR)
      .catch((e) => setError((e as Error).message));
  }, [id]);
  useEffect(load, [load]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!r) return <p className="text-sm text-stone-400">Loading…</p>;

  return (
    <div>
      <Link href="/projects" className="text-sm text-stone-500 hover:underline">← All projects</Link>
      <div className="flex items-start justify-between gap-3 mt-2">
        <h1 className="text-xl font-bold tracking-tight">{r.name}</h1>
        {isOwner(me) && !editing && <SmallButton onClick={() => setEditing(true)}>Edit project</SmallButton>}
      </div>
      <Flash msg={flash} />
      {editing && <EditProject id={id} onCancel={() => setEditing(false)}
        onDone={() => { setEditing(false); setFlash("Project updated."); load(); me.reload(); }} />}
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
          <Code>Billing</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.account.billed)}</div>
          <div className="text-xs text-stone-500">billed · {inrShort(r.account.collected)} collected</div>
        </Card>
        <Card className="p-3">
          <Code>Stock</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.inventory.stockValue)}</div>
          <div className="text-xs text-stone-500">stock on site</div>
        </Card>
        <Card className="p-3">
          <Code>Purchases</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.order.purchaseTotal)}</div>
          <div className="text-xs text-stone-500">committed purchases</div>
        </Card>
        <Card className="p-3">
          <Code>Expenses</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{inrShort(r.expense.approvedTotal)}</div>
          <div className="text-xs text-stone-500">
            {r.expense.pendingCount > 0 ? `${r.expense.pendingCount} awaiting approval` : "all approved"}
          </div>
        </Card>
      </div>

      <div className="mt-6">
        <SiteDiary projectId={id} />
      </div>
    </div>
  );
}
