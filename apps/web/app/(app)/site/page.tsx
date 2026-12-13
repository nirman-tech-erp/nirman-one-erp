"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarDays, Truck } from "lucide-react";
import { api } from "@/lib/api";
import { Card, Tag } from "@/lib/ui";
import { useMe } from "@/lib/me";
import { SiteDiary } from "@/lib/diary";

interface LookAhead {
  items: Array<{
    id: string; title: string; start: string; end: string;
    progressPct: number; critical: boolean;
    blockedBy: Array<{ id: string; title: string; progressPct: number }>;
  }>;
}
interface Delivery { id: string; refNo: string; status: string; vendor: string; items: string | null }

const fmt = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** One project card: the next two weeks of work and the material on its way. */
function SiteCard({ project }: { project: { id: string; code: string; name: string; city: string | null } }) {
  const [ahead, setAhead] = useState<LookAhead | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);

  useEffect(() => {
    api<LookAhead>(`/projects/${project.id}/look-ahead?weeks=2`).then(setAhead).catch(() => setAhead({ items: [] }));
    api<{ items: Delivery[] }>(`/purchase-orders?projectId=${project.id}`)
      .then((r) => setDeliveries(r.items.filter((d) => d.status === "APPROVED")))
      .catch(() => setDeliveries([]));
  }, [project.id]);

  const blocked = ahead?.items.filter((t) => t.blockedBy.length > 0).length ?? 0;

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-lg font-semibold tracking-tight">{project.name}</div>
          <div className="text-xs text-stone-500">{[project.city, project.code].filter(Boolean).join(" · ")}</div>
        </div>
        <Link href={`/projects/${project.id}/planning`}
          className="shrink-0 text-sm font-medium border border-stone-300 rounded-lg px-3 py-1.5 hover:bg-stone-50">
          Full schedule →
        </Link>
      </div>

      <div className="mt-4 flex items-center gap-2 text-sm font-medium">
        <CalendarDays size={16} className="text-stone-500" /> Next two weeks
        {blocked > 0 && <Tag tone="bad">{blocked} waiting on earlier work</Tag>}
      </div>
      {!ahead && <p className="text-sm text-stone-400 mt-2">Loading…</p>}
      {ahead && ahead.items.length === 0 && (
        <p className="text-sm text-stone-500 mt-2">No work scheduled in the next two weeks.</p>
      )}
      <div className="mt-2 divide-y divide-stone-100">
        {ahead?.items.slice(0, 6).map((t) => (
          <div key={t.id} className="py-2 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm truncate">
                {t.title}{t.critical && <span className="ml-2"><Tag tone="warn">critical</Tag></span>}
              </div>
              <div className="text-xs text-stone-500">
                {fmt(t.start)} – {fmt(t.end)}
                {t.blockedBy.length > 0 && (
                  <span className="text-red-600"> · waiting on {t.blockedBy.map((b) => b.title).join(", ")}</span>
                )}
              </div>
            </div>
            <div className="w-24 shrink-0">
              <div className="h-1.5 bg-stone-100 rounded">
                <div className="h-1.5 bg-amber-400 rounded" style={{ width: `${Math.min(100, t.progressPct)}%` }} />
              </div>
              <div className="text-[11px] text-stone-500 text-right mt-0.5 font-mono">{Math.round(t.progressPct)}%</div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Link href={`/projects/${project.id}/planning`} className={quick}>Update work progress</Link>
        <Link href="/orders" className={quick}>Receive material</Link>
        <Link href="/stock" className={quick}>Record material used</Link>
        <Link href="/expense" className={quick}>Add an expense</Link>
      </div>

      <div className="mt-4 flex items-center gap-2 text-sm font-medium">
        <Truck size={16} className="text-stone-500" /> Material on its way
      </div>
      {deliveries && deliveries.length === 0 && (
        <p className="text-sm text-stone-500 mt-2">Nothing waiting to be received.</p>
      )}
      <div className="mt-2 space-y-2">
        {deliveries?.map((d) => (
          <div key={d.id} className="text-sm border border-stone-200 rounded-lg px-3 py-2">
            <div className="font-medium">{d.vendor}</div>
            <div className="text-xs text-stone-500">{d.items ?? "—"} · {d.refNo}</div>
          </div>
        ))}
      </div>

      <div className="mt-5 pt-4 border-t border-stone-100">
        <SiteDiary projectId={project.id} limit={3} />
      </div>
    </Card>
  );
}

const quick = "text-sm bg-amber-50 border border-amber-300 text-stone-800 rounded-lg px-3 py-1.5 hover:bg-amber-100";

export default function MySitePage() {
  const me = useMe();
  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold tracking-tight">
          {me.projects.length === 1 ? "My site" : "My sites"}
        </h1>
        <p className="text-sm text-stone-500 mt-0.5">Hello {me.name.split(" ")[0]} — here is what is coming up.</p>
      </div>
      {me.projects.length === 0 && (
        <Card className="p-6 text-sm text-stone-600 flex items-start gap-2">
          <AlertTriangle size={16} className="text-amber-600 mt-0.5 shrink-0" />
          You have not been put on a project yet. Ask your Project Manager or the Owner to add you to one.
        </Card>
      )}
      <div className="space-y-4">
        {me.projects.map((p) => <SiteCard key={p.id} project={p} />)}
      </div>
    </div>
  );
}
