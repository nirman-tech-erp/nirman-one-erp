"use client";
import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api, inr, inrShort } from "@/lib/api";
import { Card, Code, Tag, statusLabel, statusTone } from "@/lib/ui";
import { isEngineer, useMe } from "@/lib/me";
import {
  AddButton, Field, Flash, FormPanel, PageHead, Select, SmallButton, idemKey, inputCls, num, useFlash,
} from "@/lib/form";

interface Po {
  id: string; refNo: string; status: string; vendor: string; project: string; projectId: string;
  items: string | null; total?: number;
}
interface Vendor { id: string; name: string }
interface Material { id: string; name: string; unit: string }
interface Line { stockItemId: string; qty: string; rate: string; gst: string }

const NEW = "__new__";
const UNITS = ["bag", "MT", "kg", "brass", "cum", "sqft", "nos", "litre", "m", "box"];
const blankLine = (): Line => ({ stockItemId: "", qty: "", rate: "", gst: "18" });

/* ---------------- new purchase order ---------------- */

/** Raise a new order, or (with `existing`) correct a draft one. */
function NewOrder({ onDone, onCancel, existing }: {
  onDone: (ref: string) => void; onCancel: () => void; existing?: PoDetail;
}) {
  const me = useMe();
  const [projectId, setProjectId] = useState(existing?.projectId ?? (me.projects.length === 1 ? me.projects[0].id : ""));
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [vendorId, setVendorId] = useState(existing?.vendorId ?? "");
  const [vName, setVName] = useState("");
  const [vGstin, setVGstin] = useState("");
  const [lines, setLines] = useState<Line[]>(existing
    ? existing.lines.filter((l) => l.stockItemId).map((l) => ({
        stockItemId: l.stockItemId!, qty: String(l.qty), rate: String(l.rate ?? ""), gst: String(l.gstPct ?? 18),
      }))
    : [blankLine()]);
  const [newMat, setNewMat] = useState({ name: "", unit: "bag", forLine: -1 });
  const [matError, setMatError] = useState("");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [key] = useState(idemKey);

  const loadLists = useCallback(() => {
    api<{ items: Vendor[] }>("/vendors").then((r) => setVendors(r.items)).catch(() => {});
    api<{ items: Material[] }>("/stock-items").then((r) => setMaterials(r.items)).catch(() => {});
  }, []);
  useEffect(loadLists, [loadLists]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (num(l.qty) ?? 0) * (num(l.rate) ?? 0), 0);

  async function addMaterial() {
    setMatError("");
    if (newMat.name.trim().length < 2) return setMatError("Enter the material's name.");
    try {
      const m = await api<Material>("/stock-items", {
        method: "POST", body: JSON.stringify({ name: newMat.name.trim(), unit: newMat.unit }),
      });
      setMaterials((ms) => [...ms, m].sort((a, b) => a.name.localeCompare(b.name)));
      setLine(newMat.forLine, { stockItemId: m.id });
      setNewMat({ name: "", unit: "bag", forLine: -1 });
    } catch (e) {
      setMatError((e as Error).message);
    }
  }

  return (
    <FormPanel title={existing ? `Edit ${existing.refNo}` : "New purchase order"} saveLabel={existing ? "Save changes" : "Create order"} onCancel={onCancel}
      onDone={() => {}}
      note="The order starts as a draft and is approved on this screen. Orders above a Project Manager's limit go to the Owner."
      onSave={async () => {
        if (!projectId) return "Pick the project.";
        let vid = vendorId;
        if (vendorId === NEW) {
          if (vName.trim().length < 2) return "Enter the vendor's name.";
          vid = (await api<Vendor>("/vendors", {
            method: "POST", body: JSON.stringify({ name: vName.trim(), gstin: vGstin.trim() || undefined }),
          })).id;
          setVendorId(vid);
          loadLists();
        }
        if (!vid) return "Pick the vendor.";
        const out = [];
        for (const [i, l] of lines.entries()) {
          const m = materials.find((x) => x.id === l.stockItemId);
          if (!m) return `Pick the material on line ${i + 1}.`;
          const qty = num(l.qty), rate = num(l.rate), gst = num(l.gst) ?? 18;
          if (!qty || qty <= 0) return `Enter the quantity on line ${i + 1}.`;
          if (!rate || rate <= 0) return `Enter the rate on line ${i + 1}.`;
          out.push({ stockItemId: m.id, description: m.name, qty, unit: m.unit, rate, gstPct: gst });
        }
        if (existing) {
          await api(`/purchase-orders/${existing.id}`, {
            method: "PATCH", body: JSON.stringify({ vendorId: vid, notes: notes.trim(), lines: out }),
          });
          return onDone(existing.refNo);
        }
        const po = await api<{ refNo: string }>("/purchase-orders", {
          method: "POST",
          headers: { "Idempotency-Key": key },
          body: JSON.stringify({ projectId, vendorId: vid, notes: notes.trim() || undefined, lines: out }),
        });
        onDone(po.refNo);
      }}>
      {existing ? (
        <Field label="Project"><div className="text-sm py-2">{existing.project}</div></Field>
      ) : (
        <Field label="Project">
          <Select value={projectId} onChange={setProjectId} placeholder="Choose project"
            options={me.projects.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
      )}
      <Field label="Vendor">
        <Select value={vendorId} onChange={setVendorId} placeholder="Choose vendor"
          options={[...vendors.map((v) => ({ value: v.id, label: v.name })), { value: NEW, label: "+ New vendor…" }]} />
      </Field>
      {vendorId === NEW && (
        <>
          <Field label="New vendor name"><input className={inputCls} value={vName} onChange={(e) => setVName(e.target.value)} /></Field>
          <Field label="GSTIN" hint="Optional"><input className={inputCls} value={vGstin} maxLength={15} onChange={(e) => setVGstin(e.target.value.toUpperCase())} /></Field>
        </>
      )}

      <div className="sm:col-span-2">
        <div className="text-xs font-medium text-stone-600 mb-1">Material</div>
        <div className="space-y-2">
          {lines.map((l, i) => {
            const unit = materials.find((m) => m.id === l.stockItemId)?.unit;
            return (
              <div key={i}>
                <div className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-12 sm:col-span-5">
                    <Select value={l.stockItemId} placeholder="Choose material"
                      onChange={(v) => v === NEW ? setNewMat({ ...newMat, forLine: i }) : setLine(i, { stockItemId: v })}
                      options={[...materials.map((m) => ({ value: m.id, label: `${m.name} (${m.unit})` })), { value: NEW, label: "+ New material…" }]} />
                  </div>
                  <input className={`${inputCls} col-span-4 sm:col-span-2`} placeholder={`Qty${unit ? ` (${unit})` : ""}`} inputMode="decimal"
                    value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
                  <input className={`${inputCls} col-span-4 sm:col-span-2`} placeholder="Rate ₹" inputMode="decimal"
                    value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} />
                  <select className={`${inputCls} col-span-3 sm:col-span-2`} value={l.gst} onChange={(e) => setLine(i, { gst: e.target.value })}>
                    {["0", "5", "12", "18", "28"].map((g) => <option key={g} value={g}>GST {g}%</option>)}
                  </select>
                  <button type="button" aria-label="Remove line" disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    className="col-span-1 text-stone-400 hover:text-red-600 disabled:opacity-30 justify-self-center">
                    <Trash2 size={16} />
                  </button>
                </div>
                {newMat.forLine === i && (
                  <div className="mt-2 flex flex-wrap gap-2 items-center bg-stone-50 rounded-lg p-2">
                    <input className={`${inputCls} flex-1 min-w-40`} placeholder="New material, e.g. TMT Fe550 — 16 mm"
                      value={newMat.name} onChange={(e) => setNewMat({ ...newMat, name: e.target.value })} />
                    <select className={`${inputCls} !w-28`} value={newMat.unit} onChange={(e) => setNewMat({ ...newMat, unit: e.target.value })}>
                      {UNITS.map((u) => <option key={u}>{u}</option>)}
                    </select>
                    <SmallButton primary onClick={addMaterial}>Add material</SmallButton>
                    <button className="text-sm text-stone-500" onClick={() => setNewMat({ name: "", unit: "bag", forLine: -1 })}>Cancel</button>
                    {matError && <p className="w-full text-sm text-red-600">{matError}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <SmallButton onClick={() => setLines((ls) => [...ls, blankLine()])}>+ Another material</SmallButton>
          <span className="text-sm">Before GST: <span className="font-mono font-semibold">{inr(total)}</span></span>
        </div>
      </div>
      <Field label="Notes for the vendor" hint="Optional" wide>
        <input className={inputCls} placeholder="e.g. Deliver before 10 am, unload at gate 2" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormPanel>
  );
}

/* ---------------- receive material against an approved order ---------------- */

interface PoDetail {
  id: string; refNo: string; projectId: string; project: string; vendor: string; vendorId: string; notes: string | null;
  lines: Array<{ stockItemId: string | null; description: string; qty: number; unit: string; rate?: number; gstPct?: number }>;
}

function Receive({ poId, onDone, onCancel }: { poId: string; onDone: (ref: string) => void; onCancel: () => void }) {
  const [po, setPo] = useState<PoDetail | null>(null);
  const [stores, setStores] = useState<Array<{ id: string; name: string }>>([]);
  const [storeId, setStoreId] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});

  useEffect(() => {
    api<PoDetail>(`/purchase-orders/${poId}`).then((p) => {
      setPo(p);
      setQty(Object.fromEntries(p.lines.filter((l) => l.stockItemId).map((l) => [l.stockItemId!, String(l.qty)])));
      api<{ items: Array<{ id: string; name: string }> }>(`/projects/${p.projectId}/sites`).then((r) => {
        setStores(r.items);
        if (r.items.length === 1) setStoreId(r.items[0].id);
      }).catch(() => {});
    }).catch(() => {});
  }, [poId]);

  if (!po) return <Card className="p-4 mb-3 text-sm text-stone-400">Loading…</Card>;
  const receivable = po.lines.filter((l) => l.stockItemId);

  return (
    <FormPanel title={`Receive material — ${po.refNo} from ${po.vendor}`} saveLabel="Material received"
      onCancel={onCancel} onDone={() => {}}
      note="Enter what actually arrived. It is added to the store's stock straight away."
      onSave={async () => {
        if (!storeId) return "Pick the store it was unloaded at.";
        const lines = [];
        for (const l of receivable) {
          const q = num(qty[l.stockItemId!] ?? "");
          if (q == null || q < 0) return `Enter how much ${l.description} arrived (0 if none).`;
          if (q > 0) lines.push({ stockItemId: l.stockItemId!, qty: q });
        }
        if (lines.length === 0) return "Nothing entered as received.";
        const out = await api<{ refNo: string }>("/stock/mrn", {
          method: "POST", body: JSON.stringify({ poId: po.id, siteId: storeId, lines }),
        });
        onDone(out.refNo);
      }}>
      <Field label="Unloaded at" wide>
        <Select value={storeId} onChange={setStoreId} placeholder="Choose store"
          options={stores.map((s) => ({ value: s.id, label: s.name }))} />
      </Field>
      <div className="sm:col-span-2 space-y-2">
        {receivable.length === 0 && <p className="text-sm text-stone-500">This order has no stock material to receive.</p>}
        {receivable.map((l) => (
          <div key={l.stockItemId} className="flex items-center gap-3">
            <div className="flex-1 text-sm">
              {l.description}
              <span className="block text-xs text-stone-500">ordered {l.qty} {l.unit}</span>
            </div>
            <input className={`${inputCls} !w-28`} inputMode="decimal" value={qty[l.stockItemId!] ?? ""}
              onChange={(e) => setQty({ ...qty, [l.stockItemId!]: e.target.value })} />
            <span className="text-sm text-stone-500 w-12">{l.unit}</span>
          </div>
        ))}
      </div>
    </FormPanel>
  );
}

/* ---------------- vendors ---------------- */

function VendorList({ onClose }: { onClose: () => void }) {
  const [vendors, setVendors] = useState<Array<{ id: string; name: string; gstin: string | null }> | null>(null);
  const [edit, setEdit] = useState({ id: "", name: "", gstin: "" });
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api<{ items: Array<{ id: string; name: string; gstin: string | null }> }>("/vendors").then((r) => setVendors(r.items)).catch(() => {});
  }, []);
  useEffect(load, [load]);
  async function save() {
    setError("");
    if (edit.name.trim().length < 2) return setError("Enter the vendor's name.");
    try {
      await api(`/vendors/${edit.id}`, { method: "PATCH", body: JSON.stringify({ name: edit.name.trim(), gstin: edit.gstin.trim() || null }) });
      setEdit({ id: "", name: "", gstin: "" });
      load();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Card className="p-4 mb-4">
      <div className="flex items-center justify-between mb-2">
        <div className="font-semibold">Vendors</div>
        <button onClick={onClose} className="text-sm text-stone-500">Close</button>
      </div>
      <p className="text-xs text-stone-500 mb-2">New vendors are added from inside a new order.</p>
      <div className="divide-y divide-stone-100">
        {vendors?.map((v) => (
          <div key={v.id} className="py-2">
            {edit.id === v.id ? (
              <div className="flex flex-wrap gap-2 items-center">
                <input className={`${inputCls} !w-56`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                <input className={`${inputCls} !w-44`} placeholder="GSTIN" maxLength={15} value={edit.gstin} onChange={(e) => setEdit({ ...edit, gstin: e.target.value.toUpperCase() })} />
                <SmallButton primary onClick={save}>Save</SmallButton>
                <button className="text-sm text-stone-500" onClick={() => setEdit({ id: "", name: "", gstin: "" })}>Cancel</button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>{v.name}{v.gstin && <span className="text-xs text-stone-400 font-mono"> · {v.gstin}</span>}</span>
                <SmallButton onClick={() => setEdit({ id: v.id, name: v.name, gstin: v.gstin ?? "" })}>Edit</SmallButton>
              </div>
            )}
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </Card>
  );
}

/* ---------------- page ---------------- */

export default function OrdersPage() {
  const me = useMe();
  const engineer = isEngineer(me);
  const [items, setItems] = useState<Po[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [adding, setAdding] = useState(false);
  const [receiving, setReceiving] = useState("");
  const [editing, setEditing] = useState<PoDetail | null>(null);
  const [vendorsOpen, setVendorsOpen] = useState(false);
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<{ items: Po[] }>("/purchase-orders").then((r) => setItems(r.items)).catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  async function startEdit(id: string) {
    setNotice("");
    try { setEditing(await api<PoDetail>(`/purchase-orders/${id}`)); }
    catch (e) { setNotice((e as Error).message); }
  }
  async function remove(po: Po) {
    if (!confirm(`Delete draft ${po.refNo}? This cannot be undone.`)) return;
    setNotice("");
    try {
      await api(`/purchase-orders/${po.id}`, { method: "DELETE" });
      setFlash(`${po.refNo} deleted.`);
      load();
    } catch (e) { setNotice((e as Error).message); }
  }

  async function decide(id: string, action: "approve" | "reject") {
    setNotice("");
    setBusy(id);
    try {
      await api(`/purchase-orders/${id}/${action}`, { method: "POST" });
      load();
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  // engineers only care about what is still to arrive and what has arrived
  const shown = engineer ? items?.filter((po) => ["APPROVED", "RECEIVED"].includes(po.status)) : items;

  return (
    <div>
      <PageHead title={engineer ? "Deliveries" : "Purchase Orders"}
        sub={engineer
          ? "Material ordered for your sites. When a delivery arrives, tap Receive material."
          : "Every order across your sites — raise, approve and receive."}
        action={!engineer && !adding ? (
          <div className="flex gap-2">
            <SmallButton onClick={() => setVendorsOpen(!vendorsOpen)}>Vendors</SmallButton>
            <AddButton label="New order" onClick={() => setAdding(true)} />
          </div>
        ) : undefined} />
      {vendorsOpen && <VendorList onClose={() => setVendorsOpen(false)} />}
      <Flash msg={flash} />
      {adding && <NewOrder onCancel={() => setAdding(false)}
        onDone={(ref) => { setAdding(false); setFlash(`${ref} created as a draft.`); load(); }} />}
      {notice && (
        <div className="mb-3 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl px-3 py-2 text-sm">{notice}</div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {shown && shown.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">{engineer ? "No deliveries yet." : "No purchase orders yet."}</Card>
      )}
      <div className="space-y-3">
        {shown?.map((po) => (
          <div key={po.id}>
            {editing?.id === po.id && <NewOrder existing={editing} onCancel={() => setEditing(null)}
              onDone={(ref) => { setEditing(null); setFlash(`${ref} updated.`); load(); }} />}
            {receiving === po.id && <Receive poId={po.id} onCancel={() => setReceiving("")}
              onDone={(ref) => { setReceiving(""); setFlash(`Received — ${ref}. Stock updated.`); load(); }} />}
            <Card className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Code>{po.refNo}</Code>
                  <div className="font-semibold mt-0.5">{po.vendor}</div>
                  <div className="text-sm text-stone-500">{po.project}</div>
                  {po.items && <div className="text-xs text-stone-500 mt-1">{po.items}</div>}
                </div>
                <div className="text-right shrink-0">
                  {po.total != null && <div className="font-mono tabular-nums font-semibold">{inrShort(po.total)}</div>}
                  <Tag tone={statusTone(po.status)}>
                    {engineer && po.status === "APPROVED" ? "On its way" : statusLabel(po.status)}
                  </Tag>
                </div>
              </div>
              {!engineer && po.status === "DRAFT" && (
                <div className="mt-3 flex gap-2">
                  <SmallButton primary disabled={busy === po.id} onClick={() => decide(po.id, "approve")}>Approve</SmallButton>
                  <SmallButton disabled={busy === po.id} onClick={() => decide(po.id, "reject")}>Reject</SmallButton>
                  <span className="flex-1" />
                  <SmallButton disabled={busy === po.id} onClick={() => startEdit(po.id)}>Edit</SmallButton>
                  <SmallButton disabled={busy === po.id} onClick={() => remove(po)}>Delete</SmallButton>
                </div>
              )}
              {po.status === "APPROVED" && receiving !== po.id && (
                <div className="mt-3">
                  <SmallButton primary onClick={() => setReceiving(po.id)}>Receive material</SmallButton>
                </div>
              )}
            </Card>
          </div>
        ))}
      </div>
    </div>
  );
}
