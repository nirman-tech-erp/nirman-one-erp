"use client";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { Card } from "@/lib/ui";
import { isEngineer, useMe } from "@/lib/me";
import { AddButton, Field, Flash, FormPanel, PageHead, Select, SmallButton, inputCls, num, useFlash } from "@/lib/form";

interface Row {
  stockItemId: string; name: string; unit: string; minLevel: string | null;
  siteId: string; siteName: string; onHand: number; low: boolean;
}

const UNITS = ["bag", "MT", "kg", "brass", "cum", "sqft", "nos", "litre", "m", "box"];

/** Material taken out of the store and used on the work. */
function UseMaterial({ onDone, onCancel }: { onDone: (msg: string) => void; onCancel: () => void }) {
  const me = useMe();
  const [projectId, setProjectId] = useState(me.projects.length === 1 ? me.projects[0].id : "");
  const [stores, setStores] = useState<Array<{ id: string; name: string }>>([]);
  const [storeId, setStoreId] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("");

  useEffect(() => {
    setStores([]); setStoreId(""); setRows([]); setItemId("");
    if (!projectId) return;
    api<{ items: Array<{ id: string; name: string }> }>(`/projects/${projectId}/sites`).then((r) => {
      setStores(r.items);
      if (r.items.length === 1) setStoreId(r.items[0].id);
    }).catch(() => {});
    api<{ items: Row[] }>(`/stock/ledger?projectId=${projectId}`).then((r) => setRows(r.items)).catch(() => {});
  }, [projectId]);

  const inStore = rows.filter((r) => r.siteId === storeId && r.onHand > 0);
  const item = inStore.find((r) => r.stockItemId === itemId);

  return (
    <FormPanel title="Record material used" saveLabel="Save" onCancel={onCancel} onDone={() => {}}
      note="This takes the quantity out of the store's stock."
      onSave={async () => {
        if (!projectId) return "Pick the project.";
        if (!storeId) return "Pick the store.";
        if (!item) return "Pick the material.";
        const q = num(qty);
        if (!q || q <= 0) return "Enter the quantity used.";
        if (q > item.onHand) return `Only ${item.onHand} ${item.unit} is in the store.`;
        const out = await api<{ refNo: string }>("/stock/issue", {
          method: "POST", body: JSON.stringify({ projectId, siteId: storeId, stockItemId: item.stockItemId, qty: q }),
        });
        onDone(`${q} ${item.unit} of ${item.name} recorded as used — ${out.refNo}.`);
      }}>
      <Field label="Project">
        <Select value={projectId} onChange={setProjectId} placeholder="Choose project"
          options={me.projects.map((p) => ({ value: p.id, label: p.name }))} />
      </Field>
      <Field label="Store">
        <Select value={storeId} onChange={setStoreId} placeholder="Choose store"
          options={stores.map((s) => ({ value: s.id, label: s.name }))} />
      </Field>
      <Field label="Material">
        <Select value={itemId} onChange={setItemId}
          placeholder={storeId && inStore.length === 0 ? "Nothing in this store" : "Choose material"}
          options={inStore.map((r) => ({ value: r.stockItemId, label: `${r.name} — ${r.onHand} ${r.unit} in store` }))} />
      </Field>
      <Field label={`Quantity used${item ? ` (${item.unit})` : ""}`}>
        <input className={inputCls} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
      </Field>
    </FormPanel>
  );
}

/** A material the company buys, with the level below which it should be re-ordered. */
function NewMaterial({ onDone, onCancel }: { onDone: (msg: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("bag");
  const [hsn, setHsn] = useState("");
  const [min, setMin] = useState("");
  return (
    <FormPanel title="New material" saveLabel="Add material" onCancel={onCancel} onDone={() => onDone(`${name} added.`)}
      note="Materials appear in every purchase order. Stock shows once a delivery is received."
      onSave={async () => {
        if (name.trim().length < 2) return "Enter the material's name.";
        const m = num(min);
        await api("/stock-items", {
          method: "POST",
          body: JSON.stringify({ name: name.trim(), unit, hsn: hsn.trim() || undefined, minLevel: m != null && m >= 0 ? m : undefined }),
        });
      }}>
      <Field label="Name" wide><input className={inputCls} placeholder="e.g. PPC Cement" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Unit">
        <select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)}>
          {UNITS.map((u) => <option key={u}>{u}</option>)}
        </select>
      </Field>
      <Field label="Warn when stock falls below" hint="Optional"><input className={inputCls} inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
      <Field label="HSN code" hint="Optional, for GST"><input className={inputCls} value={hsn} maxLength={10} onChange={(e) => setHsn(e.target.value)} /></Field>
    </FormPanel>
  );
}

/** All materials, with their low-stock warning level — managers correct them here. */
function MaterialList({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [items, setItems] = useState<Array<{ id: string; name: string; unit: string; hsn: string | null; minLevel: number | null }> | null>(null);
  const [edit, setEdit] = useState({ id: "", name: "", hsn: "", min: "" });
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api<{ items: Array<{ id: string; name: string; unit: string; hsn: string | null; minLevel: number | null }> }>("/stock-items")
      .then((r) => setItems(r.items)).catch(() => {});
  }, []);
  useEffect(load, [load]);
  async function save() {
    setError("");
    if (edit.name.trim().length < 2) return setError("Enter the material's name.");
    const m = num(edit.min);
    try {
      await api(`/stock-items/${edit.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: edit.name.trim(), hsn: edit.hsn.trim() || null, minLevel: m != null && m >= 0 ? m : null }),
      });
      setEdit({ id: "", name: "", hsn: "", min: "" });
      load(); onSaved();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Card className="p-4 mb-4">
      <div className="flex items-center justify-between mb-2">
        <div className="font-semibold">Materials</div>
        <button onClick={onClose} className="text-sm text-stone-500">Close</button>
      </div>
      <div className="divide-y divide-stone-100">
        {items?.map((m) => (
          <div key={m.id} className="py-2">
            {edit.id === m.id ? (
              <div className="flex flex-wrap gap-2 items-center">
                <input className={`${inputCls} !w-56`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                <input className={`${inputCls} !w-28`} placeholder="HSN" value={edit.hsn} onChange={(e) => setEdit({ ...edit, hsn: e.target.value })} />
                <input className={`${inputCls} !w-36`} placeholder={`Min level (${m.unit})`} inputMode="decimal" value={edit.min} onChange={(e) => setEdit({ ...edit, min: e.target.value })} />
                <SmallButton primary onClick={save}>Save</SmallButton>
                <button className="text-sm text-stone-500" onClick={() => setEdit({ id: "", name: "", hsn: "", min: "" })}>Cancel</button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>{m.name} <span className="text-xs text-stone-400">({m.unit}{m.minLevel != null ? ` · warn below ${m.minLevel}` : ""}{m.hsn ? ` · HSN ${m.hsn}` : ""})</span></span>
                <SmallButton onClick={() => setEdit({ id: m.id, name: m.name, hsn: m.hsn ?? "", min: m.minLevel != null ? String(m.minLevel) : "" })}>Edit</SmallButton>
              </div>
            )}
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </Card>
  );
}

export default function StockPage() {
  const engineer = isEngineer(useMe());
  const [items, setItems] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<"" | "use" | "new" | "list">("");
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<{ items: Row[] }>("/stock/ledger").then((r) => setItems(r.items)).catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  const done = (msg: string) => { setForm(""); setFlash(msg); load(); };
  const lowCount = items?.filter((i) => i.low).length ?? 0;
  return (
    <div>
      <PageHead title={engineer ? "Material" : "Stock"} sub="Material on hand at each site."
        action={!form ? (
          <div className="flex gap-2">
            {!engineer && <SmallButton onClick={() => setForm("list")}>Materials</SmallButton>}
            {!engineer && <SmallButton onClick={() => setForm("new")}>New material</SmallButton>}
            <AddButton label="Material used" onClick={() => setForm("use")} />
          </div>
        ) : undefined} />
      <Flash msg={flash} />
      {form === "use" && <UseMaterial onCancel={() => setForm("")} onDone={done} />}
      {form === "list" && <MaterialList onClose={() => setForm("")} onSaved={load} />}
      {form === "new" && <NewMaterial onCancel={() => setForm("")} onDone={done} />}
      {lowCount > 0 && (
        <div className="mb-3 flex items-center gap-2 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl px-3 py-2 text-sm">
          <AlertTriangle size={16} /> {lowCount} item{lowCount > 1 ? "s" : ""} below minimum level
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {items && items.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">
          No material received at any site yet. Stock appears here when a delivery is received on the {engineer ? "Deliveries" : "Orders"} screen.
        </Card>
      )}
      <div className="space-y-3">
        {items?.map((s) => (
          <Card key={`${s.stockItemId}-${s.siteId}`} className="p-4 flex items-center justify-between gap-3">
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
