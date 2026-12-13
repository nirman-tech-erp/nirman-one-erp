"use client";
import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
import { api, inr } from "@/lib/api";
import { Card, Tag } from "@/lib/ui";
import { isEngineer, useMe } from "@/lib/me";
import { AddButton, Field, Flash, FormPanel, PageHead, SmallButton, inputCls, num, useFlash } from "@/lib/form";

type Mark = "P" | "H" | "A";
interface Worker {
  id: string; name: string; trade: string; contractor: string | null; phone: string | null;
  active: boolean; dailyWage?: number | null;
}
interface DayRow { id: string; name: string; trade: string; contractor: string | null; status: Mark | null; overtimeHours: number }
interface Day { date: string; workers: DayRow[]; marked: boolean; present: number; half: number; absent: number; markedBy: string | null }
interface Summary {
  from: string; to: string; dates: string[];
  workers: Array<{ id: string; name: string; trade: string; active: boolean; marks: Record<string, Mark>;
    present: number; half: number; absent: number; overtimeHours: number; manDays: number; dailyWage?: number | null; wages?: number | null }>;
  daily: Array<{ date: string; marked: boolean; present: number; half: number; absent: number }>;
  totals: { manDays: number; daysMarked: number; wages?: number };
}

const TRADES = ["Mason", "Helper", "Carpenter", "Bar bender", "Electrician", "Plumber", "Painter", "Tiler", "Welder", "Operator", "Watchman"];
const MARKS: Array<{ v: Mark; label: string; on: string }> = [
  { v: "P", label: "Present", on: "bg-emerald-600 text-white border-emerald-600" },
  { v: "H", label: "Half", on: "bg-amber-400 text-stone-900 border-amber-400" },
  { v: "A", label: "Absent", on: "bg-red-600 text-white border-red-600" },
];
const CELL: Record<Mark, string> = { P: "bg-emerald-500 text-white", H: "bg-amber-300 text-stone-900", A: "bg-red-500 text-white" };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const shift = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const nice = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/* ---------------- add / edit a worker ---------------- */

function WorkerForm({ projectId, worker, onDone, onCancel }: {
  projectId: string; worker?: Worker; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const me = useMe();
  const [name, setName] = useState(worker?.name ?? "");
  const [trade, setTrade] = useState(worker?.trade ?? "Helper");
  const [contractor, setContractor] = useState(worker?.contractor ?? "");
  const [phone, setPhone] = useState(worker?.phone ?? "");
  const [wage, setWage] = useState(worker?.dailyWage != null ? String(worker.dailyWage) : "");
  return (
    <FormPanel title={worker ? `Edit ${worker.name}` : "Add a worker"} saveLabel={worker ? "Save" : "Add worker"}
      onCancel={onCancel} onDone={() => onDone(worker ? `${name} updated.` : `${name} added.`)}
      onSave={async () => {
        if (name.trim().length < 2) return "Enter the worker's name.";
        const w = num(wage);
        const body = {
          name: name.trim(), trade, contractor: contractor.trim(), phone: phone.trim(),
          ...(me.seesPrices ? { dailyWage: w && w > 0 ? w : worker ? null : undefined } : {}),
        };
        if (worker) await api(`/workers/${worker.id}`, { method: "PATCH", body: JSON.stringify(body) });
        else await api(`/projects/${projectId}/workers`, { method: "POST", body: JSON.stringify(body) });
      }}>
      <Field label="Name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Work">
        <select className={inputCls} value={trade} onChange={(e) => setTrade(e.target.value)}>
          {(TRADES.includes(trade) ? TRADES : [trade, ...TRADES]).map((t) => <option key={t}>{t}</option>)}
        </select>
      </Field>
      <Field label="Labour contractor" hint="Optional"><input className={inputCls} value={contractor} onChange={(e) => setContractor(e.target.value)} /></Field>
      <Field label="Phone" hint="Optional"><input className={inputCls} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      {me.seesPrices && (
        <Field label="Daily wage (₹)" hint="Used to work out the month's wages"><input className={inputCls} inputMode="decimal" value={wage} onChange={(e) => setWage(e.target.value)} /></Field>
      )}
    </FormPanel>
  );
}

/* ---------------- mark a day ---------------- */

function MarkDay({ projectId, onSaved }: { projectId: string; onSaved: (msg: string) => void }) {
  const engineer = isEngineer(useMe());
  const [date, setDate] = useState(today());
  const [day, setDay] = useState<Day | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [ot, setOt] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Day>(`/projects/${projectId}/attendance?date=${date}`).then((d) => {
      setDay(d);
      setMarks(Object.fromEntries(d.workers.filter((w) => w.status).map((w) => [w.id, w.status!])));
      setOt(Object.fromEntries(d.workers.filter((w) => w.overtimeHours > 0).map((w) => [w.id, String(w.overtimeHours)])));
    }).catch((e) => setError((e as Error).message));
  }, [projectId, date]);
  useEffect(load, [load]);

  async function save() {
    setError("");
    if (!day) return;
    const missing = day.workers.filter((w) => !marks[w.id]);
    if (missing.length) return setError(`Mark everyone first — ${missing.length} not marked yet (${missing.slice(0, 3).map((w) => w.name).join(", ")}${missing.length > 3 ? "…" : ""}).`);
    setBusy(true);
    try {
      await api(`/projects/${projectId}/attendance`, {
        method: "PUT",
        body: JSON.stringify({
          date,
          marks: day.workers.map((w) => ({ workerId: w.id, status: marks[w.id], overtimeHours: num(ot[w.id] ?? "") ?? 0 })),
        }),
      });
      const p = Object.values(marks).filter((m) => m === "P").length;
      onSaved(`Attendance for ${nice(date)} saved — ${p} present.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const count = (m: Mark) => Object.values(marks).filter((x) => x === m).length;
  return (
    <div>
      <div className="flex flex-wrap items-end gap-2 mb-3">
        <Field label="Day">
          <input type="date" className={`${inputCls} !w-44`} value={date} max={today()}
            min={engineer ? shift(today(), -1) : shift(today(), -60)} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </Field>
        {day && day.workers.length > 0 && (
          <SmallButton onClick={() => setMarks(Object.fromEntries(day.workers.map((w) => [w.id, "P" as Mark])))}>Everyone present</SmallButton>
        )}
        {!adding && <SmallButton onClick={() => setAdding(true)}>+ Worker</SmallButton>}
      </div>
      {adding && <WorkerForm projectId={projectId} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); onSaved(m); load(); }} />}
      {day?.marked && (
        <p className="text-xs text-stone-500 mb-2">Already saved{day.markedBy ? ` by ${day.markedBy}` : ""} — change anything below and save again to correct it.</p>
      )}
      {day && day.workers.length === 0 && (
        <Card className="p-6 text-sm text-stone-500">No workers on this site yet. Add the first one with “+ Worker”.</Card>
      )}
      <div className="space-y-2">
        {day?.workers.map((w) => (
          <Card key={w.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-medium">{w.name}</div>
              <div className="text-xs text-stone-500">{w.trade}{w.contractor ? ` · ${w.contractor}` : ""}</div>
            </div>
            <div className="flex items-center gap-1.5">
              {MARKS.map((m) => (
                <button key={m.v} type="button" onClick={() => setMarks({ ...marks, [w.id]: m.v })}
                  className={`text-xs font-medium px-2.5 py-1.5 rounded-lg border ${marks[w.id] === m.v ? m.on : "border-stone-300 text-stone-600 hover:bg-stone-50"}`}>
                  {m.label}
                </button>
              ))}
              <input className={`${inputCls} !w-16 !py-1.5 text-xs`} placeholder="OT h" inputMode="decimal" title="Overtime hours"
                disabled={marks[w.id] === "A"} value={ot[w.id] ?? ""} onChange={(e) => setOt({ ...ot, [w.id]: e.target.value })} />
            </div>
          </Card>
        ))}
      </div>
      {day && day.workers.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button onClick={save} disabled={busy}
            className="bg-stone-900 text-white text-sm font-medium px-4 py-2 rounded-lg disabled:opacity-50">
            {busy ? "Saving…" : "Save attendance"}
          </button>
          <span className="text-sm text-stone-600">{count("P")} present · {count("H")} half day · {count("A")} absent</span>
        </div>
      )}
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </div>
  );
}

/* ---------------- last 30 days ---------------- */

function Month({ projectId }: { projectId: string }) {
  const me = useMe();
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => {
    setS(null);
    api<Summary>(`/projects/${projectId}/attendance/summary?days=30`).then(setS).catch(() => {});
  }, [projectId]);
  if (!s) return <p className="text-sm text-stone-400">Loading…</p>;
  if (s.workers.length === 0) return <Card className="p-6 text-sm text-stone-500">No attendance yet.</Card>;
  // Sundays are the usual rest day, so they are not counted as missed
  const notMarked = s.daily.filter((d) => !d.marked && d.date !== s.to && new Date(d.date + "T00:00:00Z").getUTCDay() !== 0).length;
  return (
    <div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        <Card className="p-3"><div className="text-xs text-stone-500">Man-days</div><div className="font-mono font-semibold">{s.totals.manDays}</div></Card>
        <Card className="p-3"><div className="text-xs text-stone-500">Days marked</div><div className="font-mono font-semibold">{s.totals.daysMarked} / {s.dates.length}</div></Card>
        <Card className="p-3"><div className="text-xs text-stone-500">Average per day</div><div className="font-mono font-semibold">{s.totals.daysMarked ? (s.totals.manDays / s.totals.daysMarked).toFixed(1) : "—"}</div></Card>
        {me.seesPrices && s.totals.wages != null && (
          <Card className="p-3"><div className="text-xs text-stone-500">Wages (30 days)</div><div className="font-mono font-semibold">{inr(s.totals.wages)}</div></Card>
        )}
      </div>
      {notMarked > 0 && <p className="text-xs text-amber-700 mb-2">{notMarked} day{notMarked > 1 ? "s" : ""} in this period {notMarked > 1 ? "were" : "was"} not marked.</p>}
      <div className="overflow-x-auto bg-white border border-stone-200 rounded-xl">
        <table className="text-xs border-collapse">
          <thead>
            <tr className="text-stone-500">
              <th className="sticky left-0 bg-white text-left font-medium px-3 py-2 min-w-36 border-b border-stone-200">Worker</th>
              {s.dates.map((d) => {
                const dt = new Date(d + "T00:00:00Z");
                return (
                  <th key={d} className={`font-medium px-0.5 py-1 border-b border-stone-200 ${dt.getUTCDay() === 0 ? "bg-stone-50" : ""}`}>
                    <div className="w-6 text-center leading-tight">{dt.getUTCDate()}<br /><span className="text-[9px] text-stone-400">{"SMTWTFS"[dt.getUTCDay()]}</span></div>
                  </th>
                );
              })}
              <th className="font-medium px-2 border-b border-stone-200 text-right">Days</th>
              {me.seesPrices && <th className="font-medium px-3 border-b border-stone-200 text-right">Wages</th>}
            </tr>
          </thead>
          <tbody>
            {s.workers.map((w) => (
              <tr key={w.id} className="border-b border-stone-100 last:border-0">
                <td className="sticky left-0 bg-white px-3 py-1.5">
                  <div className={`font-medium ${w.active ? "" : "text-stone-400"}`}>{w.name}</div>
                  <div className="text-[10px] text-stone-400">{w.trade}</div>
                </td>
                {s.dates.map((d) => {
                  const m = w.marks[d];
                  return (
                    <td key={d} className="px-0.5 py-1">
                      <div className={`w-6 h-6 rounded text-[10px] font-semibold flex items-center justify-center ${m ? CELL[m] : "bg-stone-100 text-stone-300"}`}>
                        {m ?? "·"}
                      </div>
                    </td>
                  );
                })}
                <td className="px-2 text-right font-mono">{w.manDays}{w.overtimeHours > 0 && <div className="text-[10px] text-stone-400">+{w.overtimeHours}h OT</div>}</td>
                {me.seesPrices && <td className="px-3 text-right font-mono whitespace-nowrap">{w.wages != null ? inr(w.wages) : <span className="text-stone-300">no wage</span>}</td>}
              </tr>
            ))}
            <tr className="bg-stone-50 text-stone-600">
              <td className="sticky left-0 bg-stone-50 px-3 py-1.5 font-medium">Present</td>
              {s.daily.map((d) => (
                <td key={d.date} className="text-center font-mono">{d.marked ? d.present + (d.half ? `½` : "") : ""}</td>
              ))}
              <td colSpan={me.seesPrices ? 2 : 1} />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex gap-3 text-xs text-stone-500">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-500 inline-block" /> Present</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-300 inline-block" /> Half day</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-500 inline-block" /> Absent</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-stone-100 inline-block" /> Not marked</span>
      </div>
    </div>
  );
}

/* ---------------- workers list ---------------- */

function WorkerList({ projectId, onSaved }: { projectId: string; onSaved: (msg: string) => void }) {
  const me = useMe();
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [editing, setEditing] = useState<string>("");
  const load = useCallback(() => {
    api<{ items: Worker[] }>(`/projects/${projectId}/workers?all=1`).then((r) => setWorkers(r.items)).catch(() => {});
  }, [projectId]);
  useEffect(load, [load]);

  async function toggle(w: Worker) {
    await api(`/workers/${w.id}`, { method: "PATCH", body: JSON.stringify({ active: !w.active }) });
    onSaved(w.active ? `${w.name} removed from the daily register.` : `${w.name} is back on the register.`);
    load();
  }

  return (
    <div>
      <div className="mb-3">
        {editing !== "new" && <AddButton label="Add worker" onClick={() => setEditing("new")} />}
      </div>
      {editing === "new" && <WorkerForm projectId={projectId} onCancel={() => setEditing("")} onDone={(m) => { setEditing(""); onSaved(m); load(); }} />}
      {workers && workers.length === 0 && <Card className="p-6 text-sm text-stone-500">No workers yet.</Card>}
      <div className="space-y-2">
        {workers?.map((w) => (
          <div key={w.id}>
            {editing === w.id && <WorkerForm projectId={projectId} worker={w} onCancel={() => setEditing("")} onDone={(m) => { setEditing(""); onSaved(m); load(); }} />}
            <Card className={`p-3 flex flex-wrap items-center justify-between gap-2 ${w.active ? "" : "opacity-60"}`}>
              <div>
                <div className="text-sm font-medium">{w.name} {!w.active && <Tag tone="mute">left site</Tag>}</div>
                <div className="text-xs text-stone-500">
                  {w.trade}{w.contractor ? ` · ${w.contractor}` : ""}{w.phone ? ` · ${w.phone}` : ""}
                  {me.seesPrices && (w.dailyWage != null ? ` · ${inr(w.dailyWage)}/day` : " · no wage set")}
                </div>
              </div>
              <div className="flex gap-2">
                <SmallButton onClick={() => setEditing(w.id)}>Edit</SmallButton>
                <SmallButton onClick={() => toggle(w)}>{w.active ? "Left site" : "Back on site"}</SmallButton>
              </div>
            </Card>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- page ---------------- */

interface Today { date: string; items: Array<{ projectId: string; name: string; workers: number; present: number; half: number; absent: number; marked: number }> }

export default function AttendancePage() {
  const me = useMe();
  const [projectId, setProjectId] = useState(me.projects[0]?.id ?? "");
  const [tab, setTab] = useState<"mark" | "month" | "workers">("mark");
  const [todayAll, setTodayAll] = useState<Today | null>(null);
  const [flash, setFlash] = useFlash();
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (me.projects.length > 1) api<Today>("/attendance/today").then(setTodayAll).catch(() => {});
  }, [me.projects.length, key]);
  const saved = (m: string) => { setFlash(m); setKey((k) => k + 1); };

  if (me.projects.length === 0) {
    return <Card className="p-6 text-sm text-stone-500">You are not on any project yet.</Card>;
  }
  return (
    <div>
      <PageHead title="Attendance" sub="Who worked on site each day — marked daily, with the last 30 days at a glance." />
      <Flash msg={flash} />

      {todayAll && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          {todayAll.items.map((p) => (
            <button key={p.projectId} onClick={() => setProjectId(p.projectId)}
              className={`text-left bg-white rounded-xl border p-3 ${projectId === p.projectId ? "border-amber-400 ring-1 ring-amber-400" : "border-stone-200 hover:bg-stone-50"}`}>
              <div className="text-sm font-medium truncate">{p.name}</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs">
                <Users size={13} className="text-stone-400" />
                {p.marked
                  ? <span><b className="font-mono">{p.present}</b> present today{p.half ? `, ${p.half} half` : ""}</span>
                  : <span className="text-amber-700">Not marked today</span>}
              </div>
            </button>
          ))}
        </div>
      )}
      {!todayAll && me.projects.length > 1 && (
        <select className={`${inputCls} !w-auto mb-4`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {me.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {me.projects.length === 1 && <div className="text-sm font-medium mb-3">{me.projects[0].name}</div>}

      <div className="flex gap-2 mb-4 overflow-x-auto">
        {([["mark", "Mark attendance"], ["month", "Last 30 days"], ["workers", "Workers"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap ${tab === k ? "bg-stone-900 text-white" : "bg-white border border-stone-200 text-stone-600"}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === "mark" && <MarkDay key={projectId} projectId={projectId} onSaved={saved} />}
      {tab === "month" && <Month key={`${projectId}-${key}`} projectId={projectId} />}
      {tab === "workers" && <WorkerList key={projectId} projectId={projectId} onSaved={saved} />}
    </div>
  );
}
