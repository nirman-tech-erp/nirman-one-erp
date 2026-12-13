"use client";
import { useCallback, useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { api } from "@/lib/api";
import { Card, Tag } from "@/lib/ui";
import { ROLE_OPTIONS, isOwner, useMe, type Role } from "@/lib/me";

interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  roleLabel: string;
  active: boolean;
  seesAllProjects: boolean;
  projects: Array<{ id: string; code: string; name: string }>;
}
interface Project { id: string; code: string; name: string; city: string | null }

const input = "w-full border border-stone-300 rounded-lg px-3 py-2 text-sm bg-white";

/** Tick boxes for projects. `editable` limits which ones this person may change. */
function ProjectPicker({ projects, value, onChange, editable }: {
  projects: Project[]; value: string[]; onChange: (ids: string[]) => void; editable?: string[];
}) {
  if (projects.length === 0) return <p className="text-sm text-stone-500">No projects yet.</p>;
  return (
    <div className="grid sm:grid-cols-2 gap-2">
      {projects.map((p) => {
        const on = value.includes(p.id);
        const locked = editable ? !editable.includes(p.id) : false;
        return (
          <label key={p.id}
            className={`flex items-start gap-2 border rounded-lg px-3 py-2 text-sm ${
              on ? "border-amber-400 bg-amber-50" : "border-stone-200"
            } ${locked ? "opacity-50" : "cursor-pointer"}`}>
            <input type="checkbox" className="mt-0.5 accent-amber-500" checked={on} disabled={locked}
              onChange={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])} />
            <span>
              <span className="font-medium">{p.name}</span>
              <span className="block text-xs text-stone-500">{[p.city, p.code].filter(Boolean).join(" · ")}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

function RolePicker({ value, onChange }: { value: Role; onChange: (r: Role) => void }) {
  return (
    <div className="grid sm:grid-cols-3 gap-2">
      {ROLE_OPTIONS.map((r) => (
        <button key={r.value} type="button" onClick={() => onChange(r.value)}
          className={`text-left border rounded-lg px-3 py-2 ${
            value === r.value ? "border-amber-400 bg-amber-50" : "border-stone-200 hover:bg-stone-50"
          }`}>
          <div className="text-sm font-medium">{r.label}</div>
          <div className="text-xs text-stone-500 mt-0.5">{r.hint}</div>
        </button>
      ))}
    </div>
  );
}

function AddPerson({ projects, onDone, onCancel }: {
  projects: Project[]; onDone: () => void; onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("SITE_ENGINEER");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setError("");
    if (name.trim().length < 2) return setError("Enter the person's name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 10) return setError("The starting password needs at least 10 characters.");
    if (role !== "OWNER_ADMIN" && projectIds.length === 0)
      return setError("Pick at least one project for this person.");
    setBusy(true);
    try {
      await api("/team", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password, role, projectIds }),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 mb-4 border-l-4 border-l-amber-400 rounded-l-none">
      <div className="flex items-center justify-between mb-3">
        <div className="font-semibold">Add a person</div>
        <button onClick={onCancel} className="text-stone-400 hover:text-stone-700" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="grid sm:grid-cols-3 gap-2">
        <input className={input} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className={input} placeholder="Email (their login)" type="email" value={email}
          onChange={(e) => setEmail(e.target.value)} />
        <input className={input} placeholder="Starting password" type="text" value={password}
          onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="text-sm font-medium mt-4 mb-2">Role</div>
      <RolePicker value={role} onChange={setRole} />
      <div className="text-sm font-medium mt-4 mb-2">Projects</div>
      {role === "OWNER_ADMIN"
        ? <p className="text-sm text-stone-500">An Owner sees every project automatically.</p>
        : <ProjectPicker projects={projects} value={projectIds} onChange={setProjectIds} />}
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button onClick={save} disabled={busy}
          className="bg-stone-900 text-white text-sm font-medium px-4 py-2 rounded-lg disabled:opacity-50">
          {busy ? "Adding…" : "Add person"}
        </button>
        <button onClick={onCancel} className="text-sm px-4 py-2 rounded-lg text-stone-600 hover:bg-stone-100">Cancel</button>
      </div>
      <p className="text-xs text-stone-500 mt-3">
        Share the email and starting password with them — they sign in on this same page.
      </p>
    </Card>
  );
}

function MemberRow({ m, projects, onChanged }: { m: Member; projects: Project[]; onChanged: () => void }) {
  const me = useMe();
  const owner = isOwner(me);
  const self = m.userId === me.userId;
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>(m.role);
  const [projectIds, setProjectIds] = useState(m.projects.map((p) => p.id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // a PM may only move Site Engineers, and only on the PM's own projects
  const canEdit = owner ? !self : m.role === "SITE_ENGINEER" && m.active;
  const editable = owner ? undefined : me.projects.map((p) => p.id);
  const pickerProjects = owner ? projects : projects.filter((p) => editable!.includes(p.id) || projectIds.includes(p.id));

  async function save() {
    setError("");
    if (owner && role !== "OWNER_ADMIN" && projectIds.length === 0) return setError("Pick at least one project.");
    // a PM sends only their own projects; the engineer's other sites are left as they are
    const send = editable ? projectIds.filter((id) => editable.includes(id)) : projectIds;
    setBusy(true);
    try {
      if (owner && role !== m.role) {
        await api(`/team/${m.userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
      }
      if (role !== "OWNER_ADMIN") {
        await api(`/team/${m.userId}/projects`, { method: "PUT", body: JSON.stringify({ projectIds: send }) });
      }
      setOpen(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setActive(active: boolean) {
    setError("");
    setBusy(true);
    try {
      await api(`/team/${m.userId}`, { method: "PATCH", body: JSON.stringify({ active }) });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={`p-4 ${m.active ? "" : "opacity-60"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium">
            {m.name}{self && <span className="text-xs text-stone-400 font-normal"> (you)</span>}
          </div>
          <div className="text-xs text-stone-500 truncate">{m.email}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!m.active && <Tag tone="mute">Deactivated</Tag>}
          <Tag tone={m.role === "OWNER_ADMIN" ? "warn" : m.role === "PROJECT_MANAGER" ? "ok" : "mute"}>{m.roleLabel}</Tag>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {m.seesAllProjects
          ? <span className="text-xs text-stone-500">All projects</span>
          : m.projects.length === 0
            ? <span className="text-xs text-red-600">No projects assigned</span>
            : m.projects.map((p) => (
              <span key={p.id} className="text-xs bg-stone-100 text-stone-700 rounded px-2 py-0.5">{p.name}</span>
            ))}
      </div>

      {canEdit && !open && (
        <div className="mt-3 flex gap-2">
          <button onClick={() => setOpen(true)}
            className="text-sm font-medium border border-stone-300 rounded-lg px-3 py-1.5 hover:bg-stone-50">
            {owner ? "Change role or projects" : "Change projects"}
          </button>
          {owner && (
            <button onClick={() => setActive(!m.active)} disabled={busy}
              className="text-sm px-3 py-1.5 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50">
              {m.active ? "Deactivate" : "Reactivate"}
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="mt-4 border-t border-stone-100 pt-4">
          {owner && (
            <>
              <div className="text-sm font-medium mb-2">Role</div>
              <RolePicker value={role} onChange={setRole} />
            </>
          )}
          <div className="text-sm font-medium mt-4 mb-2">Projects</div>
          {role === "OWNER_ADMIN"
            ? <p className="text-sm text-stone-500">An Owner sees every project automatically.</p>
            : <ProjectPicker projects={pickerProjects} value={projectIds} onChange={setProjectIds} editable={editable} />}
          <div className="mt-4 flex gap-2">
            <button onClick={save} disabled={busy}
              className="bg-stone-900 text-white text-sm font-medium px-4 py-2 rounded-lg disabled:opacity-50">
              {busy ? "Saving…" : "Save"}
            </button>
            <button onClick={() => { setOpen(false); setRole(m.role); setProjectIds(m.projects.map((p) => p.id)); setError(""); }}
              className="text-sm px-4 py-2 rounded-lg text-stone-600 hover:bg-stone-100">Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </Card>
  );
}

export default function TeamPage() {
  const me = useMe();
  const owner = isOwner(me);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<{ items: Member[] }>("/team").then((r) => setMembers(r.items)).catch((e) => setError((e as Error).message));
    api<{ items: Project[] }>("/projects?limit=100")
      .then((r) => setProjects([...r.items].sort((a, b) => a.code.localeCompare(b.code))))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  const groups: Array<[string, Member[]]> = members
    ? [
      ["Owners", members.filter((m) => m.role === "OWNER_ADMIN")],
      ["Project Managers", members.filter((m) => m.role === "PROJECT_MANAGER")],
      ["Site Engineers", members.filter((m) => m.role === "SITE_ENGINEER")],
    ]
    : [];

  return (
    <div>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Team</h1>
          <p className="text-sm text-stone-500 mt-0.5">
            {owner
              ? "Add people, choose their role, and decide which projects each one works on."
              : "The people on your projects. You can move Site Engineers between your projects."}
          </p>
        </div>
        {owner && !adding && (
          <button onClick={() => setAdding(true)}
            className="shrink-0 flex items-center gap-1.5 bg-stone-900 text-white text-sm font-medium px-3 py-2 rounded-lg">
            <Plus size={15} /> Add person
          </button>
        )}
      </div>

      {adding && (
        <AddPerson projects={projects} onCancel={() => setAdding(false)}
          onDone={() => { setAdding(false); load(); }} />
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!members && !error && <p className="text-sm text-stone-400">Loading…</p>}

      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} className="mb-5">
          <h2 className="text-sm font-semibold text-stone-500 mb-2">{title} · {list.length}</h2>
          <div className="space-y-3">
            {list.map((m) => (
              <MemberRow key={`${m.userId}-${m.role}-${m.active}-${m.projects.map((p) => p.id).join()}`}
                m={m} projects={projects} onChanged={load} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
