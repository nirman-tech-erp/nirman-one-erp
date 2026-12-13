"use client";
import { useCallback, useEffect, useState } from "react";
import { api, inr, inrShort } from "@/lib/api";
import { Card, Code, Tag, statusLabel, statusTone } from "@/lib/ui";
import { isOwner, useMe } from "@/lib/me";
import {
  AddButton, Field, Flash, FormPanel, PageHead, Select, SmallButton, idemKey, inputCls, num, useFlash,
} from "@/lib/form";

interface TB { rows: Array<{ code: string; name: string; type: string; debit: number; credit: number }>; totals: { debit: number; credit: number }; balanced: boolean; }
interface Inv { id: string; refNo: string; type: string; status: string; total: number; paid: number; balance: number; retentionAmt: number | null; project: string; }
interface Pay { id: string; refNo: string; direction: string; amount: number; tdsAmount: number; method: string | null; paidAt: string; invoiceRef: string | null; vendor: string | null }

const STATES = [
  ["27", "Maharashtra"], ["24", "Gujarat"], ["29", "Karnataka"], ["33", "Tamil Nadu"], ["36", "Telangana"],
  ["07", "Delhi"], ["09", "Uttar Pradesh"], ["08", "Rajasthan"], ["23", "Madhya Pradesh"], ["30", "Goa"],
] as const;
const METHODS = ["NEFT", "RTGS", "UPI", "Cheque", "Cash"];

/* ---------------- raise a bill to the client ---------------- */

function NewBill({ onDone, onCancel }: { onDone: (msg: string) => void; onCancel: () => void }) {
  const me = useMe();
  const [projectId, setProjectId] = useState(me.projects.length === 1 ? me.projects[0].id : "");
  const [type, setType] = useState("RA_BILL");
  const [work, setWork] = useState("");
  const [retention, setRetention] = useState("5");
  const [gst, setGst] = useState("18");
  const [state, setState] = useState("27");
  const [key] = useState(idemKey);

  const w = num(work) ?? 0;
  const ret = type === "RA_BILL" ? w * ((num(retention) ?? 0) / 100) : 0;
  const preview = (w - ret) * (1 + (num(gst) ?? 0) / 100);

  return (
    <FormPanel title="Raise a bill" saveLabel="Raise bill" onCancel={onCancel} onDone={() => {}}
      note="GST is split into CGST + SGST or IGST automatically from the client's state."
      onSave={async () => {
        if (!projectId) return "Pick the project.";
        if (!w || w <= 0) return "Enter the value of work done.";
        const out = await api<{ refNo: string; total: number }>("/invoices", {
          method: "POST",
          headers: { "Idempotency-Key": key },
          body: JSON.stringify({
            projectId, type, placeOfSupply: state, gstPct: num(gst) ?? 18, workValue: w,
            retentionPct: type === "RA_BILL" ? num(retention) ?? 0 : 0,
          }),
        });
        onDone(`${out.refNo} raised for ${inr(out.total)}.`);
      }}>
      <Field label="Project">
        <Select value={projectId} onChange={setProjectId} placeholder="Choose project"
          options={me.projects.map((p) => ({ value: p.id, label: p.name }))} />
      </Field>
      <Field label="Bill type">
        <Select value={type} onChange={setType} options={[
          { value: "RA_BILL", label: "RA bill (running account)" }, { value: "TAX_INVOICE", label: "Tax invoice" },
        ]} />
      </Field>
      <Field label="Value of work done (₹)"><input className={inputCls} inputMode="decimal" value={work} onChange={(e) => setWork(e.target.value)} /></Field>
      {type === "RA_BILL" && (
        <Field label="Retention held back (%)"><input className={inputCls} inputMode="decimal" value={retention} onChange={(e) => setRetention(e.target.value)} /></Field>
      )}
      <Field label="GST">
        <Select value={gst} onChange={setGst} options={["0", "5", "12", "18"].map((g) => ({ value: g, label: `${g}%` }))} />
      </Field>
      <Field label="Client's state">
        <Select value={state} onChange={setState} options={STATES.map(([c, n]) => ({ value: c, label: n }))} />
      </Field>
      {w > 0 && (
        <div className="sm:col-span-2 text-sm text-stone-600">
          Bill total about <span className="font-mono font-semibold">{inr(preview)}</span>
          {ret > 0 && <> · retention {inr(ret)} held back</>}
        </div>
      )}
    </FormPanel>
  );
}

/* ---------------- payments (Owner) ---------------- */

function ReceivePayment({ inv, onDone, onCancel }: { inv: Inv; onDone: (msg: string) => void; onCancel: () => void }) {
  const [amount, setAmount] = useState(String(inv.balance));
  const [method, setMethod] = useState("NEFT");
  const [key] = useState(idemKey);
  return (
    <FormPanel title={`Payment received — ${inv.refNo}`} saveLabel="Record payment" onCancel={onCancel} onDone={() => {}}
      onSave={async () => {
        const a = num(amount);
        if (!a || a <= 0) return "Enter the amount received.";
        const out = await api<{ refNo: string }>("/payments", {
          method: "POST", headers: { "Idempotency-Key": key },
          body: JSON.stringify({ direction: "RECEIPT", invoiceId: inv.id, amount: a, method }),
        });
        const left = Math.round((inv.balance - a) * 100) / 100;
        onDone(`${out.refNo}: ${inr(a)} received against ${inv.refNo}.${left > 0.5 ? ` ${inr(left)} still due.` : " Paid in full."}`);
      }}>
      <div className="sm:col-span-2 text-sm text-stone-600">
        Bill {inr(inv.total)}{inv.paid > 0 && <> · already received {inr(inv.paid)}</>} · <b>due {inr(inv.balance)}</b>
      </div>
      <Field label="Amount received (₹)" hint="Enter less than the due amount for a part payment"><input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Paid by"><Select value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: m }))} /></Field>
    </FormPanel>
  );
}

function PayVendor({ onDone, onCancel }: { onDone: (msg: string) => void; onCancel: () => void }) {
  const [vendors, setVendors] = useState<Array<{ id: string; name: string }>>([]);
  const [vendorId, setVendorId] = useState("");
  const [amount, setAmount] = useState("");
  const [tds, setTds] = useState("0");
  const [method, setMethod] = useState("NEFT");
  const [key] = useState(idemKey);
  useEffect(() => {
    api<{ items: Array<{ id: string; name: string }> }>("/vendors").then((r) => setVendors(r.items)).catch(() => {});
  }, []);
  const a = num(amount) ?? 0;
  const t = a * ((num(tds) ?? 0) / 100);
  return (
    <FormPanel title="Pay a vendor" saveLabel="Record payment" onCancel={onCancel} onDone={() => {}}
      note="TDS is deducted from what you pay and recorded for your TDS return."
      onSave={async () => {
        if (!vendorId) return "Pick the vendor.";
        if (!a || a <= 0) return "Enter the bill amount being paid.";
        const pct = num(tds) ?? 0;
        const out = await api<{ refNo: string; netPaid: number }>("/payments", {
          method: "POST", headers: { "Idempotency-Key": key },
          body: JSON.stringify({
            direction: "DISBURSEMENT", vendorId, amount: a, tdsPct: pct,
            tdsSection: pct > 0 ? "194C" : undefined, method,
          }),
        });
        onDone(`${out.refNo}: ${inr(out.netPaid)} paid to the vendor.`);
      }}>
      <Field label="Vendor">
        <Select value={vendorId} onChange={setVendorId} placeholder="Choose vendor" options={vendors.map((v) => ({ value: v.id, label: v.name }))} />
      </Field>
      <Field label="Bill amount (₹)"><input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="TDS">
        <Select value={tds} onChange={setTds} options={[
          { value: "0", label: "No TDS" }, { value: "1", label: "1% — contractor, individual (194C)" },
          { value: "2", label: "2% — contractor, company (194C)" },
        ]} />
      </Field>
      <Field label="Paid by"><Select value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: m }))} /></Field>
      {a > 0 && (
        <div className="sm:col-span-2 text-sm text-stone-600">
          You pay <span className="font-mono font-semibold">{inr(a - t)}</span>{t > 0 && <> · TDS {inr(t)} kept back</>}
        </div>
      )}
    </FormPanel>
  );
}

/* ---------------- page ---------------- */

export default function AccountsPage() {
  const me = useMe();
  const owner = isOwner(me); // the company books are the Owner's; a PM sees bills for their sites
  const [tb, setTb] = useState<TB | null>(null);
  const [invoices, setInvoices] = useState<Inv[] | null>(null);
  const [payments, setPayments] = useState<Pay[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<"" | "bill" | "pay">("");
  const [receiving, setReceiving] = useState("");
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    if (owner) {
      api<TB>("/accounts/trial-balance").then(setTb).catch((e) => setError((e as Error).message));
      api<{ items: Pay[] }>("/payments").then((r) => setPayments(r.items)).catch(() => {});
    }
    api<{ items: Inv[] }>("/invoices").then((r) => setInvoices(r.items)).catch((e) => setError((e as Error).message));
  }, [owner]);
  useEffect(load, [load]);

  const done = (msg: string) => { setForm(""); setReceiving(""); setFlash(msg); load(); };
  async function cancelBill(i: Inv) {
    if (!confirm(`Cancel ${i.refNo}? The books get a reversing entry; the bill stays on record as cancelled.`)) return;
    try {
      await api(`/invoices/${i.id}/cancel`, { method: "POST" });
      done(`${i.refNo} cancelled.`);
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <div>
      <PageHead title={owner ? "Accounts" : "Billing"}
        sub={owner
          ? "Billing, collections and books — GST invoices, RA bills and TDS."
          : "RA bills and invoices for your projects."}
        action={!form ? (
          <div className="flex gap-2">
            {owner && <SmallButton onClick={() => setForm("pay")}>Pay vendor</SmallButton>}
            <AddButton label="Raise bill" onClick={() => setForm("bill")} />
          </div>
        ) : undefined} />
      <Flash msg={flash} />
      {form === "bill" && <NewBill onCancel={() => setForm("")} onDone={done} />}
      {form === "pay" && <PayVendor onCancel={() => setForm("")} onDone={done} />}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="text-sm font-medium mb-2">Bills to clients</div>
      {invoices && invoices.length === 0 && <Card className="p-6 text-sm text-stone-500 mb-4">No bills raised yet.</Card>}
      <div className="space-y-3 mb-6">
        {invoices?.map((i) => (
          <div key={i.id}>
            {receiving === i.id && <ReceivePayment inv={i} onCancel={() => setReceiving("")} onDone={done} />}
            <Card className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Code>{i.refNo}{i.type === "RA_BILL" ? " · RA bill" : ""}</Code>
                  <div className="font-semibold mt-0.5">{i.project}</div>
                  {i.retentionAmt != null && i.retentionAmt > 0 && (
                    <div className="text-xs text-stone-500">retention withheld {inrShort(i.retentionAmt)}</div>
                  )}
                </div>
                <div className="text-right">
                  <div className={`font-mono tabular-nums font-semibold ${i.status === "CANCELLED" ? "line-through text-stone-400" : ""}`}>{inrShort(i.total)}</div>
                  <Tag tone={statusTone(i.status)}>{statusLabel(i.status)}</Tag>
                  {i.status === "PARTLY_PAID" && (
                    <div className="text-xs text-stone-500 mt-1">{inrShort(i.paid)} received · <span className="text-amber-700">{inrShort(i.balance)} due</span></div>
                  )}
                </div>
              </div>
              {owner && (i.status === "SUBMITTED" || i.status === "PARTLY_PAID") && receiving !== i.id && (
                <div className="mt-3 flex gap-2">
                  <SmallButton primary onClick={() => setReceiving(i.id)}>Payment received</SmallButton>
                  {i.status === "SUBMITTED" && <SmallButton onClick={() => cancelBill(i)}>Cancel bill</SmallButton>}
                </div>
              )}
            </Card>
          </div>
        ))}
      </div>

      {owner && payments && payments.length > 0 && (
        <Card className="p-4 mb-4">
          <Code>Payments</Code>
          <div className="mt-2 divide-y divide-stone-100">
            {payments.map((p) => (
              <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                <span>
                  <span className="font-mono text-xs text-stone-400">{p.refNo}</span>{" "}
                  {p.direction === "RECEIPT" ? `Received · ${p.invoiceRef ?? ""}` : `Paid · ${p.vendor ?? ""}`}
                  {p.method && <span className="text-stone-400"> · {p.method}</span>}
                </span>
                <span className={`font-mono tabular-nums ${p.direction === "RECEIPT" ? "text-emerald-700" : ""}`}>
                  {p.direction === "RECEIPT" ? "+" : "−"}{inrShort(p.amount - p.tdsAmount)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tb && tb.rows.length > 0 && (
        <Card className="p-4 mb-4">
          <div className="flex items-center justify-between">
            <Code>Trial balance</Code>
            <Tag tone={tb.balanced ? "ok" : "bad"}>{tb.balanced ? "Books balanced" : "Books need review"}</Tag>
          </div>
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
    </div>
  );
}
