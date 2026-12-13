"use client";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { api, inr } from "@/lib/api";
import { Card, Code, Tag, statusLabel, statusTone } from "@/lib/ui";
import { isEngineer, useMe } from "@/lib/me";
import { AddButton, Field, Flash, FormPanel, PageHead, Select, SmallButton, inputCls, num, useFlash } from "@/lib/form";
import { Photo, PhotoButton, uploadPhoto } from "@/lib/photo";

const CATEGORIES = [
  ["CC-SITE", "Site consumables"], ["CC-LABOUR", "Labour / petty wages"], ["CC-TRANSPORT", "Transport & fuel"],
  ["CC-REPAIR", "Tools & repairs"], ["CC-SAFETY", "Safety"], ["CC-OFFICE", "Site office"], ["CC-OTHER", "Other"],
] as const;

interface Exp {
  id: string;
  refNo: string;
  description: string;
  amount: number;
  status: string;
  project: string;
  projectId: string;
  lastActor: string | null;
  submittedBy: string | null;
  submittedById: string;
  receiptDocId: string | null;
  costCode: string | null;
}

/** Add an expense, or (with `existing`) correct a pending one. A bill photo can go with either. */
function ExpenseForm({ existing, onDone, onCancel }: {
  existing?: Exp; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const me = useMe();
  const [projectId, setProjectId] = useState(existing?.projectId ?? (me.projects.length === 1 ? me.projects[0].id : ""));
  const [what, setWhat] = useState(existing?.description ?? "");
  const [amount, setAmount] = useState(existing ? String(existing.amount) : "");
  const [cat, setCat] = useState(existing?.costCode ?? "CC-SITE");
  const [photo, setPhoto] = useState<File | null>(null);
  return (
    <FormPanel title={existing ? `Edit ${existing.refNo}` : "Add an expense"}
      saveLabel={existing ? "Save changes" : "Submit expense"} onCancel={onCancel} onDone={() => {}}
      note={isEngineer(me)
        ? "Your Project Manager approves it. You can change it until then."
        : "Expenses within your approval limit can be approved straight away below."}
      onSave={async () => {
        if (!projectId) return "Pick the project.";
        if (what.trim().length < 3) return "Write what the money was spent on.";
        const a = num(amount);
        if (!a || a <= 0) return "Enter the amount.";
        let id = existing?.id, ref = existing?.refNo;
        if (existing) {
          await api(`/expenses/${existing.id}`, {
            method: "PATCH", body: JSON.stringify({ description: what.trim(), amount: a, costCode: cat }),
          });
        } else {
          const out = await api<{ id: string; refNo: string }>("/expenses", {
            method: "POST", body: JSON.stringify({ projectId, description: what.trim(), amount: a, costCode: cat }),
          });
          id = out.id; ref = out.refNo;
        }
        if (photo && id) {
          try { await uploadPhoto("EXPENSE", id, photo); }
          catch { return onDone(`${ref} saved, but the bill photo did not go through — add it again from the list.`); }
        }
        onDone(existing ? `${ref} updated.` : `${ref} submitted for approval.`);
      }}>
      {existing ? (
        <Field label="Project"><div className="text-sm py-2">{existing.project}</div></Field>
      ) : (
        <Field label="Project">
          <Select value={projectId} onChange={setProjectId} placeholder="Choose project"
            options={me.projects.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
      )}
      <Field label="Type">
        <Select value={cat} onChange={setCat} options={CATEGORIES.map(([v, l]) => ({ value: v, label: l }))} />
      </Field>
      <Field label="What was it for" wide><input className={inputCls} placeholder="e.g. Diesel for mixer — 40 litres" value={what} onChange={(e) => setWhat(e.target.value)} /></Field>
      <Field label="Amount (₹)"><input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Bill photo" hint="Optional — a photo of the bill or receipt">
        <div className="flex items-center gap-2 py-0.5">
          <PhotoButton label={photo ? "Change photo" : existing?.receiptDocId ? "Replace photo" : "Add photo"} onPick={setPhoto} />
          {photo && <span className="text-xs text-emerald-700 truncate">✓ {photo.name}</span>}
        </div>
      </Field>
    </FormPanel>
  );
}

export default function ExpensePage() {
  const me = useMe();
  const engineer = isEngineer(me);
  const [items, setItems] = useState<Exp[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState("");
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<{ items: Exp[] }>("/expenses")
      .then((r) => setItems(r.items))
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  async function decide(id: string, action: "approve" | "reject") {
    setNotice("");
    try {
      await api(`/expenses/${id}/${action}`, { method: "POST" });
      load();
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  async function withdraw(e: Exp) {
    if (!confirm(`Delete ${e.refNo} (${e.description})? This cannot be undone.`)) return;
    setNotice("");
    try {
      await api(`/expenses/${e.id}`, { method: "DELETE" });
      setFlash(`${e.refNo} deleted.`);
      load();
    } catch (err) {
      setNotice((err as Error).message);
    }
  }
  const done = (m: string) => { setAdding(false); setEditing(""); setFlash(m); load(); };

  return (
    <div>
      <PageHead title={engineer ? "My expenses" : "Expense"}
        sub={engineer
          ? "Expenses you have submitted and whether they are approved."
          : "Site expenses and approvals — every approval is recorded with who approved it."}
        action={!adding ? <AddButton label="Add expense" onClick={() => setAdding(true)} /> : undefined} />
      <Flash msg={flash} />
      {adding && <ExpenseForm onCancel={() => setAdding(false)} onDone={done} />}
      {notice && (
        <div className="mb-3 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl px-3 py-2 text-sm">
          {notice}
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {items && items.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">No expenses yet.</Card>
      )}
      <div className="space-y-3">
        {items?.map((e) => {
          const mayChange = e.status === "PENDING" && (!engineer || e.submittedById === me.userId);
          return (
            <div key={e.id}>
              {editing === e.id && <ExpenseForm existing={e} onCancel={() => setEditing("")} onDone={done} />}
              <Card className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-3 min-w-0">
                    {e.receiptDocId && <Photo docId={e.receiptDocId} size={48} />}
                    <div className="min-w-0">
                      <div className="font-medium">{e.description}</div>
                      <div className="text-xs text-stone-500 mt-0.5">
                        {e.project}{!engineer && e.submittedBy ? ` · by ${e.submittedBy}` : ""} · <Code>{e.refNo}</Code>
                      </div>
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold whitespace-nowrap">{inr(e.amount)}</div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  {e.status === "APPROVED" ? (
                    <span className="flex items-center gap-1 text-emerald-700 text-xs">
                      <CheckCircle2 size={14} /> Approved{e.lastActor ? ` · ${e.lastActor}` : ""}
                    </span>
                  ) : e.status === "PENDING" ? (
                    <span className="flex items-center gap-1 text-amber-700 text-xs">
                      <Clock size={14} /> Pending
                    </span>
                  ) : (
                    <Tag tone={statusTone(e.status)}>{statusLabel(e.status)}{e.lastActor ? ` · ${e.lastActor}` : ""}</Tag>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {mayChange && editing !== e.id && <SmallButton onClick={() => setEditing(e.id)}>Edit</SmallButton>}
                    {mayChange && <SmallButton onClick={() => withdraw(e)}>Delete</SmallButton>}
                    {!engineer && e.status === "PENDING" && (
                      <>
                        <SmallButton onClick={() => decide(e.id, "reject")}>Reject</SmallButton>
                        <SmallButton primary onClick={() => decide(e.id, "approve")}>Approve</SmallButton>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>
    </div>
  );
}
