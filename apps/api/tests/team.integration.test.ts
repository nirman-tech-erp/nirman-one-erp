import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { closePool } from "@erp/db";

const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

let server: Server;
let base = "";
let ownerToken = "";
let towerB = "";
let galaxy = "";

const api = (path: string, init: RequestInit = {}, token = ownerToken) =>
  fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });

d("team, roles and project assignment", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => {
        const a = server.address();
        base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
        resolve();
      });
    });
    const reg = await (await api("/auth/register-org", {
      method: "POST",
      body: JSON.stringify({
        orgName: "Team Test Constructions", name: "Priya Nair",
        email: `owner-${Date.now()}@t.in`, password: "correct horse battery",
      }),
    }, "")).json();
    ownerToken = reg.accessToken;

    towerB = (await (await api("/projects", {
      method: "POST", body: JSON.stringify({ name: "Tower B", builtAreaSqFt: 42000 }),
    })).json()).id;
    galaxy = (await (await api("/projects", {
      method: "POST", body: JSON.stringify({ name: "Galaxy Park", builtAreaSqFt: 68000 }),
    })).json()).id;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await closePool();
  });

  it("the owner adds a site engineer and puts them on one site only", async () => {
    const res = await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Arjun Shah", email: `eng-${Date.now()}@t.in`,
        password: "site engineer pw", role: "SITE_ENGINEER", projectIds: [towerB],
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.roleLabel).toBe("Site Engineer");
    expect(body.projectsAssigned).toBe(1);
    expect(body.seesAllProjects).toBe(false);
  });

  it("that engineer sees only the site they are on, not the other one", async () => {
    const email = `eng2-${Date.now()}@t.in`;
    await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Ravi Kumar", email, password: "another site pw",
        role: "SITE_ENGINEER", projectIds: [towerB],
      }),
    });
    const login = await (await api("/auth/login", {
      method: "POST", body: JSON.stringify({ email, password: "another site pw" }),
    }, "")).json();

    const list = await (await api("/projects", {}, login.accessToken)).json();
    expect(list.items.map((p: { id: string }) => p.id)).toEqual([towerB]);

    // and the other project is invisible even by direct id
    const direct = await api(`/projects/${galaxy}`, {}, login.accessToken);
    expect(direct.status).toBe(404);

    const me = await (await api("/me", {}, login.accessToken)).json();
    expect(me.seesAllProjects).toBe(false);
    expect(me.canAddPeople).toBe(false);
  });

  it("an accountant sees every project without being assigned to any", async () => {
    const email = `acc-${Date.now()}@t.in`;
    await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Meera Joshi", email, password: "accounts pass",
        role: "ACCOUNTANT", projectIds: [],
      }),
    });
    const login = await (await api("/auth/login", {
      method: "POST", body: JSON.stringify({ email, password: "accounts pass" }),
    }, "")).json();
    const list = await (await api("/projects", {}, login.accessToken)).json();
    expect(list.items.length).toBeGreaterThanOrEqual(2);
    const me = await (await api("/me", {}, login.accessToken)).json();
    expect(me.seesAllProjects).toBe(true);
  });

  it("one person can be put on several sites", async () => {
    const email = `pm-${Date.now()}@t.in`;
    const created = await (await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Sunil Rao", email, password: "manager pass 1",
        role: "PROJECT_MANAGER", projectIds: [towerB],
      }),
    })).json();
    await api(`/team/${created.userId}/projects`, {
      method: "POST", body: JSON.stringify({ projectIds: [galaxy] }),
    });
    const mine = await (await api(`/team/${created.userId}/projects`)).json();
    expect(mine.items.map((p: { id: string }) => p.id).sort()).toEqual([towerB, galaxy].sort());

    await api(`/team/${created.userId}/projects/${galaxy}`, { method: "DELETE" });
    const after = await (await api(`/team/${created.userId}/projects`)).json();
    expect(after.items).toHaveLength(1);
  });

  it("a non-owner cannot add people", async () => {
    const email = `sup-${Date.now()}@t.in`;
    await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Anil More", email, password: "supervisor pw",
        role: "SITE_SUPERVISOR", projectIds: [towerB],
      }),
    });
    const login = await (await api("/auth/login", {
      method: "POST", body: JSON.stringify({ email, password: "supervisor pw" }),
    }, "")).json();
    const res = await api("/team", {
      method: "POST",
      body: JSON.stringify({
        name: "Sneaky", email: `x-${Date.now()}@t.in`,
        password: "should not work", role: "OWNER_ADMIN", projectIds: [],
      }),
    }, login.accessToken);
    expect(res.status).toBe(403);
  });

  it("refuses to strip the only owner of their access", async () => {
    const team = await (await api("/team")).json();
    const owner = team.items.find((m: { role: string }) => m.role === "OWNER_ADMIN");
    const res = await api(`/team/${owner.userId}`, {
      method: "PATCH", body: JSON.stringify({ role: "SITE_SUPERVISOR" }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain("only owner");
  });
});
