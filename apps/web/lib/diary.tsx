"use client";
import { useCallback, useEffect, useState } from "react";
import { NotebookPen } from "lucide-react";
import { api } from "./api";
import { Card } from "./ui";
import { Field, FormPanel, SmallButton, inputCls, num, today } from "./form";
import { useMe } from "./me";

interface Log {
  id: string; logDate: string; notes: string;
  manpowerCount: number | null; weather: string | null; author: string | null; authorId: string;
}

function EditLog({ log, onDone, onCancel }: { log: Log; onDone: () => void; onCancel: () => void }) {
  const [notes, setNotes] = useState(log.notes);
  const [workers, setWorkers] = useState(log.manpowerCount != null ? String(log.manpowerCount) : "");
  const [weather, setWeather] = useState(log.weather ?? "");
  return (
    <FormPanel title={`Edit diary — ${fmt(log.logDate)}`} saveLabel="Save" onCancel={onCancel} onDone={onDone}
      onSave={async () => {
        if (notes.trim().length < 3) return "Write what happened on site.";
        const w = num(workers);
        await api(`/daily-logs/${log.id}`, {
          method: "PATCH",
          body: JSON.stringify({ notes: notes.trim(), manpowerCount: w != null ? Math.round(w) : null, weather: weather.trim() || null }),
        });
      }}>
      <Field label="Work done, problems, visitors" wide>
        <textarea className={`${inputCls} min-h-24`} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <Field label="Workers on site"><input className={inputCls} inputMode="numeric" value={workers} onChange={(e) => setWorkers(e.target.value)} /></Field>
      <Field label="Weather"><input className={inputCls} value={weather} onChange={(e) => setWeather(e.target.value)} /></Field>
    </FormPanel>
  );
}

const fmt = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** The day-by-day record of a site: what was done, how many workers, the weather. */
export function SiteDiary({ projectId, limit = 5 }: { projectId: string; limit?: number }) {
  const me = useMe();
  const [editing, setEditing] = useState("");
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState("");
  const [workers, setWorkers] = useState("");
  const [weather, setWeather] = useState("");

  const load = useCallback(() => {
    api<{ items: Log[] }>(`/projects/${projectId}/daily-logs`).then((r) => setLogs(r.items)).catch(() => setLogs([]));
  }, [projectId]);
  useEffect(load, [load]);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <NotebookPen size={16} className="text-stone-500" /> Site diary
        </div>
        {!adding && <SmallButton onClick={() => setAdding(true)}>+ Today's entry</SmallButton>}
      </div>
      {adding && (
        <FormPanel title="Site diary entry" saveLabel="Save entry"
          onCancel={() => setAdding(false)}
          onDone={() => { setAdding(false); setNotes(""); setWorkers(""); setWeather(""); load(); }}
          onSave={async () => {
            if (notes.trim().length < 3) return "Write what happened on site.";
            const w = num(workers);
            await api(`/projects/${projectId}/daily-logs`, {
              method: "POST",
              body: JSON.stringify({
                logDate: date, notes: notes.trim(),
                manpowerCount: w != null ? Math.round(w) : undefined,
                weather: weather.trim() || undefined,
              }),
            });
          }}>
          <Field label="Work done, problems, visitors" wide>
            <textarea className={`${inputCls} min-h-24`} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. First floor column shuttering done. Cement delivery delayed by a day." />
          </Field>
          <Field label="Date"><input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Workers on site"><input className={inputCls} inputMode="numeric" value={workers} onChange={(e) => setWorkers(e.target.value)} /></Field>
          <Field label="Weather" hint="Optional"><input className={inputCls} placeholder="e.g. Sunny, light rain" value={weather} onChange={(e) => setWeather(e.target.value)} /></Field>
        </FormPanel>
      )}
      {logs && logs.length === 0 && !adding && <p className="text-sm text-stone-500">No entries yet.</p>}
      <div className="space-y-2">
        {logs?.slice(0, limit).map((l) => {
          const mine = l.authorId === me.userId || me.seesPrices; // managers can fix anyone's entry
          return editing === l.id ? (
            <EditLog key={l.id} log={l} onCancel={() => setEditing("")} onDone={() => { setEditing(""); load(); }} />
          ) : (
            <Card key={l.id} className="p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs text-stone-500">
                  {fmt(l.logDate)}
                  {l.manpowerCount != null && ` · ${l.manpowerCount} workers`}
                  {l.weather && ` · ${l.weather}`}
                  {l.author && ` · ${l.author}`}
                </div>
                {mine && (
                  <div className="flex gap-3 text-xs shrink-0">
                    <button className="text-stone-500 hover:text-stone-900" onClick={() => setEditing(l.id)}>Edit</button>
                    <button className="text-stone-500 hover:text-red-600" onClick={async () => {
                      if (!confirm("Delete this diary entry?")) return;
                      await api(`/daily-logs/${l.id}`, { method: "DELETE" }).catch(() => {});
                      load();
                    }}>Delete</button>
                  </div>
                )}
              </div>
              <div className="text-sm mt-0.5 whitespace-pre-line">{l.notes}</div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
