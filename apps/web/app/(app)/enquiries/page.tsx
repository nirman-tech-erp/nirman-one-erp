"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Phone } from "lucide-react";
import { api } from "@/lib/api";
import { Card, Tag } from "@/lib/ui";
import { isOwner, useMe } from "@/lib/me";
import { AddButton, Field, Flash, FormPanel, PageHead, Select, SmallButton, inputCls, num, useFlash } from "@/lib/form";

interface Lead {
  id: string; name: string; phone: string | null; source: string | null; notes: string | null;
  status: string; projectId: string | null; createdAt: string;
}

const STAGES: Array<{ value: string; label: string; tone: "ok" | "warn" | "bad" | "mute" }> = [
  { value: "NEW", label: "New", tone: "warn" },
  { value: "CONTACTED", label: "Contacted", tone: "mute" },
  { value: "SITE_VISIT", label: "Site visit", tone: "mute" },
  { value: "NEGOTIATION", label: "Negotiation", tone: "warn" },
  { value: "WON", label: "Won — project", tone: "ok" },
  { value: "LOST", label: "Lost", tone: "bad" },
];
const SOURCES = ["Walk-in", "Phone call", "Referral", "Website", "Newspaper ad", "Broker", "Other"];
const stage = (s: string) => STAGES.find((x) => x.value === s) ?? STAGES[0];

function NewLead({ onDone, onCancel, existing }: { onDone: (msg: string) => void; onCancel: () => void; existing?: Lead }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [phone, setPhone] = useState(existing?.phone ?? "");
  const [source, setSource] = useState(existing?.source ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  return (
    <FormPanel title={existing ? `Edit enquiry — ${existing.name}` : "New enquiry"} saveLabel={existing ? "Save" : "Save enquiry"}
      onCancel={onCancel} onDone={() => onDone(existing ? `${name} updated.` : `Enquiry from ${name} saved.`)}
      onSave={async () => {
        if (name.trim().length < 2) return "Enter the customer's name.";
        if (phone && !/^[+\d][\d\s-]{6,}$/.test(phone.trim())) return "Check the phone number.";
        const body = JSON.stringify({
          name: name.trim(), phone: phone.trim() || undefined,
          source: source || undefined, notes: notes.trim() || undefined,
        });
        if (existing) await api(`/leads/${existing.id}`, { method: "PATCH", body });
        else await api("/leads", { method: "POST", body });
      }}>
      <Field label="Customer name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Phone"><input className={inputCls} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      <Field label="Came from">
        <Select value={source} onChange={setSource} placeholder="Choose" options={SOURCES.map((s) => ({ value: s, label: s }))} />
      </Field>
      <Field label="What they want" wide>
        <textarea className={`${inputCls} min-h-20`} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. G+3 bungalow on 2,400 sqft plot in Baner, budget ₹1.8 Cr" />
      </Field>
    </FormPanel>
  );
}

function Convert({ lead, onDone, onCancel }: { lead: Lead; onDone: (msg: string) => void; onCancel: () => void }) {
  const me = useMe();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  return (
    <FormPanel title={`Start a project for ${lead.name}`} saveLabel="Create project" onCancel={onCancel} onDone={() => {}}
      note="The enquiry is marked won and the project appears on the Projects screen. Add the Project Manager on the Team screen."
      onSave={async () => {
        if (name.trim().length < 2) return "Enter the project name.";
        const a = num(area);
        if (!a || a <= 0) return "Enter the built-up area in sqft.";
        const out = await api<{ code: string }>(`/leads/${lead.id}/convert`, {
          method: "POST", body: JSON.stringify({ projectName: name.trim(), builtAreaSqFt: a, city: city.trim() || undefined }),
        });
        me.reload();
        onDone(`Project ${out.code} created for ${lead.name}.`);
      }}>
      <Field label="Project name" wide><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="City"><input className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} /></Field>
      <Field label="Built-up area (sqft)"><input className={inputCls} inputMode="numeric" value={area} onChange={(e) => setArea(e.target.value)} /></Field>
    </FormPanel>
  );
}

function LeadCard({ lead, onChanged }: { lead: Lead; onChanged: (msg?: string) => void }) {
  const owner = isOwner(useMe());
  const [converting, setConverting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const st = stage(lead.status);
  const open = lead.status !== "WON" && lead.status !== "LOST";

  async function move(status: string) {
    setError("");
    try {
      await api(`/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      onChanged();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <div>
      {editing && <NewLead existing={lead} onCancel={() => setEditing(false)} onDone={(m) => { setEditing(false); onChanged(m); }} />}
      {converting && <Convert lead={lead} onCancel={() => setConverting(false)}
        onDone={(m) => { setConverting(false); onChanged(m); }} />}
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-semibold">{lead.name}</div>
            <div className="text-xs text-stone-500 mt-0.5 flex flex-wrap items-center gap-x-2">
              {lead.phone && <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1 hover:underline"><Phone size={12} />{lead.phone}</a>}
              {lead.source && <span>{lead.source}</span>}
              <span>{new Date(lead.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
            </div>
            {lead.notes && <div className="text-sm text-stone-600 mt-1.5">{lead.notes}</div>}
          </div>
          <Tag tone={st.tone}>{st.label}</Tag>
        </div>
        {open && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select className={`${inputCls} !w-auto`} value={lead.status} onChange={(e) => move(e.target.value)}>
              {STAGES.filter((s) => s.value !== "WON").map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            {owner && !converting && <SmallButton primary onClick={() => setConverting(true)}>Won — start project</SmallButton>}
            <span className="flex-1" />
            {!editing && <SmallButton onClick={() => setEditing(true)}>Edit</SmallButton>}
            <SmallButton onClick={async () => {
              if (!confirm(`Delete the enquiry from ${lead.name}?`)) return;
              try { await api(`/leads/${lead.id}`, { method: "DELETE" }); onChanged(`Enquiry from ${lead.name} deleted.`); }
              catch (e) { setError((e as Error).message); }
            }}>Delete</SmallButton>
          </div>
        )}
        {lead.projectId && (
          <Link href={`/projects/${lead.projectId}`} className="inline-block mt-2 text-sm text-stone-700 hover:underline">Open project →</Link>
        )}
        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      </Card>
    </div>
  );
}

export default function EnquiriesPage() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [flash, setFlash] = useFlash();

  const load = useCallback(() => {
    api<{ items: Lead[] }>("/leads").then((r) => setLeads(r.items)).catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  const shown = leads?.filter((l) => filter === "all" || (l.status !== "WON" && l.status !== "LOST"));
  return (
    <div>
      <PageHead title="Enquiries" sub="Customers who asked about building with you — follow them up until they sign."
        action={!adding ? <AddButton label="New enquiry" onClick={() => setAdding(true)} /> : undefined} />
      <Flash msg={flash} />
      {adding && <NewLead onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setFlash(m); load(); }} />}
      <div className="flex gap-2 mb-3">
        {(["open", "all"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === f ? "bg-stone-900 text-white" : "bg-white border border-stone-200 text-stone-600"}`}>
            {f === "open" ? "Open" : "All"}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!leads && !error && <p className="text-sm text-stone-400">Loading…</p>}
      {shown && shown.length === 0 && <Card className="p-6 text-sm text-stone-500">No {filter === "open" ? "open " : ""}enquiries.</Card>}
      <div className="space-y-3">
        {shown?.map((l) => <LeadCard key={l.id} lead={l} onChanged={(m) => { if (m) setFlash(m); load(); }} />)}
      </div>
    </div>
  );
}
