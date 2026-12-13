"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Camera, Clock } from "lucide-react";
import { api, inr } from "@/lib/api";
import { Card, Code, Tag } from "@/lib/ui";
import { isEngineer, useMe } from "@/lib/me";
import { AddButton, Field, FormPanel, Select, SmallButton, inputCls, num, today } from "@/lib/form";
import { Photo, PhotoButton, uploadPhoto } from "@/lib/photo";

/* ---------------- types ---------------- */

interface SchedTask {
  id: string; title: string; plannedStart: string; plannedEnd: string;
  baselineEnd: string | null; progressPct: number; floatDays: number; durationDays: number;
  critical: boolean; slipDays: number | null; assignee: string | null;
  requiresPhoto: boolean; completionPhotoDocId: string | null;
}
interface Schedule {
  name: string; start: string; forecastFinish: string | null;
  baselineFinish: string | null; slipDays: number | null;
  progressPct: number; criticalCount: number; tasks: SchedTask[];
}
interface LookAhead {
  window: { from: string; to: string; weeks: number };
  items: Array<{
    id: string; title: string; assignee: string | null; start: string; end: string;
    progressPct: number; critical: boolean; floatDays: number;
    blockedBy: Array<{ id: string; title: string; progressPct: number }>;
  }>;
}
interface Forecast {
  items: Array<{
    stockItemId: string; name: string; unit: string;
    requiredQty: number; onHand: number; onOrder: number; shortfall: number;
    neededBy: string; orderBy: string; urgent: boolean;
  }>;
  note?: string;
}

/* ---------------- date helpers ---------------- */

const DAY = 86400000;
const day = (iso: string) => Math.round(Date.parse(iso + "T00:00:00Z") / DAY);
const fmt = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/* ---------------- Gantt ---------------- */

function Gantt({ s }: { s: Schedule }) {
  const geom = useMemo(() => {
    if (!s.tasks.length) return null;
    const starts = s.tasks.map((t) => day(t.plannedStart));
    const ends = s.tasks.map((t) =>
      Math.max(day(t.plannedEnd), t.baselineEnd ? day(t.baselineEnd) : 0));
    const min = Math.min(...starts);
    const max = Math.max(...ends);
    const days = Math.max(1, max - min + 1);
    return { min, days, pxPerDay: Math.max(6, Math.min(26, 760 / days)) };
  }, [s.tasks]);

  if (!geom) {
    return <Card className="p-6 text-sm text-stone-500">
      No tasks scheduled yet. Add tasks with durations and link them to see the plan here.
    </Card>;
  }

  const width = geom.days * geom.pxPerDay;
  const rowH = 34;
  const x = (iso: string) => (day(iso) - geom.min) * geom.pxPerDay;
  const w = (a: string, b: string) => Math.max(geom.pxPerDay, (day(b) - day(a) + 1) * geom.pxPerDay);
  const index = new Map(s.tasks.map((t, i) => [t.id, i]));

  return (
    <div>
      <div className="flex flex-wrap gap-3 mb-3 text-xs text-stone-500">
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-2.5 rounded-sm bg-stone-300 inline-block" /> baseline
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-2.5 rounded-sm bg-stone-800 inline-block" /> planned
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-2.5 rounded-sm bg-amber-400 inline-block" /> critical path
        </span>
      </div>

      <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
        <div className="flex">
          {/* task names stay put while the timeline scrolls */}
          <div className="shrink-0 border-r border-stone-200">
            <div className="h-8 px-3 flex items-center text-xs font-medium text-stone-500 border-b border-stone-200">
              Task
            </div>
            {s.tasks.map((t) => (
              <div key={t.id} style={{ height: rowH }}
                className="px-3 flex items-center gap-1.5 text-sm border-b border-stone-100 last:border-0 w-44 md:w-56">
                <span className="truncate" title={t.title}>{t.title}</span>
                {t.completionPhotoDocId && <Camera size={12} className="text-emerald-600 shrink-0" />}
                {t.requiresPhoto && !t.completionPhotoDocId && (
                  <Camera size={12} className="text-stone-300 shrink-0" />
                )}
              </div>
            ))}
          </div>

          <div className="overflow-x-auto flex-1">
            <div style={{ width }}>
              <div className="h-8 border-b border-stone-200 relative">
                {Array.from({ length: Math.ceil(geom.days / 7) }).map((_, i) => (
                  <span key={i} style={{ left: i * 7 * geom.pxPerDay }}
                    className="absolute top-2 text-[10px] text-stone-400 pl-1 border-l border-stone-200 h-6">
                    {fmt(new Date((geom.min + i * 7) * DAY).toISOString().slice(0, 10))}
                  </span>
                ))}
              </div>

              <div className="relative">
                {/* dependency lines drawn behind the bars */}
                <svg className="absolute inset-0 pointer-events-none" width={width}
                  height={s.tasks.length * rowH}>
                  {s.tasks.map((t) => {
                    const i = index.get(t.id)!;
                    return s.tasks
                      .filter((p) => day(p.plannedEnd) < day(t.plannedStart))
                      .slice(0, 0) // links come from the API's dependency graph; bars alone imply nothing
                      .map((p) => {
                        const j = index.get(p.id)!;
                        return (
                          <path key={`${p.id}-${t.id}`}
                            d={`M ${x(p.plannedEnd) + w(p.plannedStart, p.plannedEnd)} ${j * rowH + rowH / 2}
                                H ${x(t.plannedStart) - 4} V ${i * rowH + rowH / 2}`}
                            fill="none" stroke="#a8a29e" strokeWidth="1" />
                        );
                      });
                  })}
                </svg>

                {s.tasks.map((t) => (
                  <div key={t.id} style={{ height: rowH }}
                    className="relative border-b border-stone-100 last:border-0">
                    {t.baselineEnd && (
                      <div className="absolute rounded-sm bg-stone-200"
                        style={{ left: x(t.plannedStart), width: w(t.plannedStart, t.baselineEnd),
                                 top: 6, height: 8 }} />
                    )}
                    <div className={`absolute rounded-sm ${t.critical ? "bg-amber-400" : "bg-stone-800"}`}
                      style={{ left: x(t.plannedStart), width: w(t.plannedStart, t.plannedEnd),
                               top: 16, height: 11 }}
                      title={`${t.title} · ${fmt(t.plannedStart)} → ${fmt(t.plannedEnd)}`}>
                      {t.progressPct > 0 && (
                        <div className="h-full rounded-sm bg-emerald-600/70"
                          style={{ width: `${Math.min(100, t.progressPct)}%` }} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-1.5">
        {s.tasks.filter((t) => t.slipDays != null && t.slipDays > 0).map((t) => (
          <div key={t.id} className="text-xs text-red-700 flex items-center gap-1.5">
            <AlertTriangle size={12} /> {t.title} is {t.slipDays} day{t.slipDays! > 1 ? "s" : ""} behind baseline
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- look-ahead ---------------- */

function LookAheadBoard({ d }: { d: LookAhead }) {
  if (!d.items.length) {
    return <Card className="p-6 text-sm text-stone-500">
      Nothing scheduled in the next {d.window.weeks} weeks.
    </Card>;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-stone-500">
        {fmt(d.window.from)} — {fmt(d.window.to)} · {d.items.length} tasks in the window
      </p>
      {d.items.map((i) => (
        <Card key={i.id} className={`p-4 ${i.critical ? "border-l-4 border-l-amber-400" : ""}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-medium">{i.title}</div>
              <div className="text-xs text-stone-500 mt-0.5">
                {fmt(i.start)} → {fmt(i.end)}
                {i.assignee ? ` · ${i.assignee}` : " · unassigned"}
              </div>
            </div>
            {i.critical
              ? <Tag tone="warn">critical path</Tag>
              : <Tag tone="mute">{i.floatDays}d float</Tag>}
          </div>
          {i.progressPct > 0 && (
            <div className="mt-2 h-1.5 bg-stone-200 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-600" style={{ width: `${i.progressPct}%` }} />
            </div>
          )}
          {i.blockedBy.length > 0 && (
            <div className="mt-2 text-xs text-red-700">
              Waiting on: {i.blockedBy.map((b) => `${b.title} (${b.progressPct}%)`).join(", ")}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

/* ---------------- material forecast ---------------- */

function Materials({ f }: { f: Forecast }) {
  if (!f.items.length) {
    return <Card className="p-6 text-sm text-stone-500">
      {f.note ?? "Nothing to order in this window."}
    </Card>;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-stone-500">
        Worked back from the schedule, the BOQ, and what is actually on site.
      </p>
      {f.items.map((m) => (
        <Card key={m.stockItemId}
          className={`p-4 ${m.urgent ? "border-l-4 border-l-red-500" : ""}`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-medium">{m.name}</div>
              <div className="text-xs text-stone-500 mt-0.5">
                needed by {fmt(m.neededBy)}
              </div>
            </div>
            {m.urgent
              ? <Tag tone="bad">order now</Tag>
              : <Tag tone="mute">order by {fmt(m.orderBy)}</Tag>}
          </div>
          <div className="mt-3 grid grid-cols-4 gap-2 text-center font-mono tabular-nums text-sm">
            <div>
              <div className="text-[10px] font-sans uppercase tracking-wider text-stone-400">need</div>
              {m.requiredQty}
            </div>
            <div>
              <div className="text-[10px] font-sans uppercase tracking-wider text-stone-400">on site</div>
              {m.onHand}
            </div>
            <div>
              <div className="text-[10px] font-sans uppercase tracking-wider text-stone-400">ordered</div>
              {m.onOrder}
            </div>
            <div className={m.shortfall > 0 ? "text-red-600 font-semibold" : ""}>
              <div className="text-[10px] font-sans uppercase tracking-wider text-stone-400">short</div>
              {m.shortfall}
            </div>
          </div>
          <div className="text-xs text-stone-400 mt-1 text-center">{m.unit}</div>
        </Card>
      ))}
    </div>
  );
}

/* ---------------- task list: progress updates and new tasks ---------------- */

function TaskRow({ t, canPlan, onChanged }: { t: SchedTask; canPlan: boolean; onChanged: () => void }) {
  const [mode, setMode] = useState<"" | "progress" | "edit">("");
  const [pct, setPct] = useState(String(Math.round(t.progressPct)));
  const [photoId, setPhotoId] = useState("");
  const [title, setTitle] = useState(t.title);
  const [days, setDays] = useState(String(t.durationDays));
  const [start, setStart] = useState(t.plannedStart);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const needsPhoto = t.requiresPhoto && !t.completionPhotoDocId;

  async function run(fn: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await fn();
      setMode("");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = (value: number) => {
    if (value >= 100 && needsPhoto && !photoId) return setError("Add a photo of the finished work first.");
    return run(() => api(`/tasks/${t.id}/progress`, {
      method: "PATCH",
      body: JSON.stringify({ progressPct: value, ...(photoId ? { completionPhotoDocId: photoId } : {}) }),
    }));
  };

  async function pickPhoto(f: File) {
    setError("");
    setBusy(true);
    try { setPhotoId(await uploadPhoto("TASK", t.id, f)); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Card className="p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-3">
          {t.completionPhotoDocId && <Photo docId={t.completionPhotoDocId} size={44} />}
          <div className="min-w-0">
            <div className="text-sm font-medium truncate">
              {t.title}{t.critical && <span className="ml-2"><Tag tone="warn">critical</Tag></span>}
              {needsPhoto && <span className="ml-2"><Tag tone="mute">photo needed</Tag></span>}
            </div>
            <div className="text-xs text-stone-500">{fmt(t.plannedStart)} → {fmt(t.plannedEnd)} · {t.durationDays} days{t.assignee ? ` · ${t.assignee}` : ""}</div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-20">
            <div className="h-1.5 bg-stone-100 rounded">
              <div className="h-1.5 bg-emerald-600 rounded" style={{ width: `${Math.min(100, t.progressPct)}%` }} />
            </div>
            <div className="text-[11px] text-stone-500 text-right mt-0.5 font-mono">{Math.round(t.progressPct)}%</div>
          </div>
          {!mode && <SmallButton onClick={() => setMode("progress")}>Update</SmallButton>}
          {!mode && canPlan && <SmallButton onClick={() => setMode("edit")}>Edit</SmallButton>}
        </div>
      </div>

      {mode === "progress" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {[25, 50, 75, 100].map((v) => (
            <SmallButton key={v} disabled={busy} onClick={() => save(v)}>{v === 100 ? "Done" : `${v}%`}</SmallButton>
          ))}
          <input className={`${inputCls} !w-20`} value={pct} onChange={(e) => setPct(e.target.value)} inputMode="numeric" />
          <SmallButton primary disabled={busy} onClick={() => {
            const v = num(pct);
            if (v == null || v < 0 || v > 100) return setError("Enter a number from 0 to 100.");
            save(v);
          }}>Save</SmallButton>
          <PhotoButton busy={busy} label={photoId ? "Photo added ✓ — change" : needsPhoto ? "Photo of finished work" : "Add photo"} onPick={pickPhoto} />
          {photoId && <Photo docId={photoId} size={40} />}
          <button onClick={() => setMode("")} className="text-sm text-stone-500 px-2">Cancel</button>
        </div>
      )}

      {mode === "edit" && (
        <div className="mt-3 grid sm:grid-cols-4 gap-2 items-end">
          <Field label="Work" wide><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Days"><input className={inputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Starts"><input className={inputCls} type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <div className="sm:col-span-4 flex flex-wrap gap-2">
            <SmallButton primary disabled={busy} onClick={() => {
              const d = num(days);
              if (title.trim().length < 2) return setError("Enter what the work is.");
              if (!d || d < 1) return setError("Enter how many days it takes.");
              run(() => api(`/tasks/${t.id}`, {
                method: "PATCH", body: JSON.stringify({ title: title.trim(), durationDays: Math.round(d), plannedStart: start }),
              }));
            }}>Save</SmallButton>
            <SmallButton disabled={busy} onClick={() => {
              if (!confirm(`Delete "${t.title}"? Tasks that waited for it will no longer be linked to it.`)) return;
              run(() => api(`/tasks/${t.id}`, { method: "DELETE" }));
            }}>Delete task</SmallButton>
            <button onClick={() => setMode("")} className="text-sm text-stone-500 px-2">Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </Card>
  );
}

function AddTask({ projectId, tasks, onDone, onCancel }: {
  projectId: string; tasks: SchedTask[]; onDone: () => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [days, setDays] = useState("7");
  const [start, setStart] = useState(today());
  const [after, setAfter] = useState("");
  const [photo, setPhoto] = useState(false);
  return (
    <FormPanel title="Add a task" saveLabel="Add task" onCancel={onCancel} onDone={onDone}
      note="If you pick a task it must wait for, the start date moves automatically when that task slips."
      onSave={async () => {
        if (title.trim().length < 2) return "Enter what the work is.";
        const d = num(days);
        if (!d || d < 1) return "Enter how many days it takes.";
        const t = await api<{ id: string }>(`/projects/${projectId}/tasks`, {
          method: "POST",
          body: JSON.stringify({ title: title.trim(), durationDays: Math.round(d), plannedStart: start, requiresPhoto: photo }),
        });
        if (after) {
          await api(`/projects/${projectId}/dependencies`, {
            method: "POST", body: JSON.stringify({ predecessorId: after, successorId: t.id }),
          });
        }
      }}>
      <Field label="Work" wide><input className={inputCls} placeholder="e.g. Second floor slab casting" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Takes (days)"><input className={inputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
      <Field label="Starts on"><input className={inputCls} type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <Field label="Can start only after" hint="Optional">
        <Select value={after} onChange={setAfter} placeholder="No earlier task"
          options={tasks.map((t) => ({ value: t.id, label: t.title }))} />
      </Field>
      <Field label="Proof">
        <label className="flex items-center gap-2 text-sm py-2">
          <input type="checkbox" className="accent-amber-500" checked={photo} onChange={(e) => setPhoto(e.target.checked)} />
          Needs a photo when finished
        </label>
      </Field>
    </FormPanel>
  );
}

function TaskList({ projectId, s, canPlan, onChanged }: {
  projectId: string; s: Schedule; canPlan: boolean; onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState("");
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        {canPlan && !adding && <AddButton label="Add task" onClick={() => setAdding(true)} />}
        {canPlan && s.tasks.length > 0 && (
          <SmallButton onClick={async () => {
            if (!confirm("Save today's plan as the baseline? Delays are measured against it from now on.")) return;
            try {
              await api(`/projects/${projectId}/baseline`, { method: "POST" });
              setMsg("Baseline saved. Delays are now measured against today's plan.");
              onChanged();
            } catch (e) { setMsg((e as Error).message); }
          }}>Save as baseline</SmallButton>
        )}
      </div>
      {msg && <p className="text-sm text-emerald-700 mb-3">{msg}</p>}
      {adding && <AddTask projectId={projectId} tasks={s.tasks} onCancel={() => setAdding(false)}
        onDone={() => { setAdding(false); onChanged(); }} />}
      {s.tasks.length === 0 && <Card className="p-6 text-sm text-stone-500">No tasks yet.{canPlan ? " Add the first one above." : ""}</Card>}
      <div className="space-y-2">
        {s.tasks.map((t) => <TaskRow key={t.id} t={t} canPlan={canPlan} onChanged={onChanged} />)}
      </div>
    </div>
  );
}

/* ---------------- page ---------------- */

export default function PlanningPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const engineer = isEngineer(me);
  const [tab, setTab] = useState<"tasks" | "gantt" | "ahead" | "materials">("tasks");
  const [sched, setSched] = useState<Schedule | null>(null);
  const [ahead, setAhead] = useState<LookAhead | null>(null);
  const [fc, setFc] = useState<Forecast | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<Schedule>(`/projects/${id}/schedule`).then(setSched).catch((e) => setError((e as Error).message));
    api<LookAhead>(`/projects/${id}/look-ahead?weeks=3`).then(setAhead).catch(() => {});
    api<Forecast>(`/projects/${id}/material-forecast?weeks=6`).then(setFc).catch(() => {});
  }, [id]);
  useEffect(load, [load]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!sched) return <p className="text-sm text-stone-400">Loading…</p>;

  return (
    <div>
      <Link href={engineer ? "/site" : `/projects/${id}`} className="text-sm text-stone-500 hover:underline">
        ← {sched.name}
      </Link>
      <h1 className="text-xl font-bold tracking-tight mt-2">Planning</h1>

      <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-3">
          <Code>Progress</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">{Math.round(sched.progressPct)}%</div>
        </Card>
        <Card className="p-3">
          <Code>Finish</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">
            {sched.forecastFinish ? fmt(sched.forecastFinish) : "—"}
          </div>
        </Card>
        <Card className="p-3">
          <Code>Slip</Code>
          <div className={`font-mono tabular-nums font-semibold mt-1 ${
            (sched.slipDays ?? 0) > 0 ? "text-red-600" : ""}`}>
            {sched.slipDays == null ? "no baseline"
              : sched.slipDays > 0 ? `${sched.slipDays}d late`
              : sched.slipDays < 0 ? `${-sched.slipDays}d early` : "on time"}
          </div>
        </Card>
        <Card className="p-3">
          <Code>Critical</Code>
          <div className="font-mono tabular-nums font-semibold mt-1">
            {sched.criticalCount}/{sched.tasks.length}
          </div>
        </Card>
      </div>

      <div className="flex gap-2 my-4 overflow-x-auto">
        {([["tasks", "Tasks"], ["gantt", "Schedule"], ["ahead", "Look-ahead"], ["materials", "Materials"]] as const)
          .map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap ${
                tab === k ? "bg-stone-900 text-white" : "bg-white border border-stone-200 text-stone-600"}`}>
              {label}
            </button>
          ))}
      </div>

      {tab === "tasks" && <TaskList projectId={id} s={sched} canPlan={!engineer} onChanged={load} />}
      {tab === "gantt" && <Gantt s={sched} />}
      {tab === "ahead" && (ahead ? <LookAheadBoard d={ahead} /> : <p className="text-sm text-stone-400">Loading…</p>)}
      {tab === "materials" && (fc ? <Materials f={fc} /> : <p className="text-sm text-stone-400">Loading…</p>)}
    </div>
  );
}
