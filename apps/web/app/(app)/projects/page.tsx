"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, inrShort } from "@/lib/api";
import { Card, SqftTag } from "@/lib/ui";
import { isOwner, useMe } from "@/lib/me";
import { AddButton, Field, Flash, FormPanel, PageHead, Select, inputCls, num, useFlash } from "@/lib/form";

interface Row {
  projectId: string;
  code: string;
  name: string;
  account: { billed: number; collected: number };
  inventory: { stockValue: number };
  order: { purchaseTotal: number; costPerSqFt: number | null };
  expense: { approvedTotal: number; pendingCount: number };
}

function NewProject({ onDone, onCancel }: { onDone: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [value, setValue] = useState("");
  const [pm, setPm] = useState("");
  const [pms, setPms] = useState<Array<{ value: string; label: string }>>([]);
  useEffect(() => {
    api<{ items: Array<{ userId: string; name: string; role: string; active: boolean }> }>("/team")
      .then((r) => setPms(r.items.filter((m) => m.role === "PROJECT_MANAGER" && m.active)
        .map((m) => ({ value: m.userId, label: m.name }))))
      .catch(() => {});
  }, []);
  return (
    <FormPanel title="New project" saveLabel="Create project" onCancel={onCancel} onDone={() => onDone(name)}
      note="A main store is created with the project, so material can be received there straight away."
      onSave={async () => {
        if (name.trim().length < 2) return "Enter the project name.";
        const a = num(area);
        if (!a || a <= 0) return "Enter the built-up area in sqft.";
        const v = num(value);
        const p = await api<{ id: string }>("/projects", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(), clientName: client.trim() || undefined, city: city.trim() || undefined,
            builtAreaSqFt: a, contractValue: v && v > 0 ? v : undefined,
          }),
        });
        if (pm) await api(`/team/${pm}/projects`, { method: "POST", body: JSON.stringify({ projectIds: [p.id] }) });
      }}>
      <Field label="Project name" wide><input className={inputCls} placeholder="e.g. Sai Heights — Wing B" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Client"><input className={inputCls} placeholder="Optional" value={client} onChange={(e) => setClient(e.target.value)} /></Field>
      <Field label="City"><input className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} /></Field>
      <Field label="Built-up area (sqft)"><input className={inputCls} inputMode="numeric" value={area} onChange={(e) => setArea(e.target.value)} /></Field>
      <Field label="Contract value (₹)" hint="Optional"><input className={inputCls} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <Field label="Project Manager" hint="Optional — you can also do this later on the Team screen" wide>
        <Select value={pm} onChange={setPm} placeholder="Not yet" options={pms} />
      </Field>
    </FormPanel>
  );
}

export default function ProjectsPage() {
  const me = useMe();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<{ items: Row[] }>("/reports/portfolio")
      .then((r) => setRows(r.items))
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  return (
    <div>
      <PageHead title="Projects"
        sub="All your sites at a glance — purchases, stock, billing and expenses, always up to date."
        action={isOwner(me) && !adding ? <AddButton label="New project" onClick={() => setAdding(true)} /> : undefined} />
      <Flash msg={flash} />
      {adding && <NewProject onCancel={() => setAdding(false)} onDone={(n) => {
        setAdding(false); setFlash(`${n} created.`); load(); me.reload();
      }} />}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!rows && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">
          No projects yet.
        </Card>
      )}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="min-w-full text-sm bg-white rounded-xl border border-stone-200 overflow-hidden">
            <thead>
              <tr className="text-left text-stone-500 border-b border-stone-200">
                <th className="py-2.5 px-3 font-medium">Project</th>
                <th className="py-2.5 px-3 font-medium">Billing</th>
                <th className="py-2.5 px-3 font-medium">Stock</th>
                <th className="py-2.5 px-3 font-medium">Purchases</th>
                <th className="py-2.5 px-3 font-medium">Expenses</th>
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
