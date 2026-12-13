/**
 * The three-role access rules: Owner sees everything, a Project Manager runs
 * only their own sites (with approval limits), a Site Engineer works only on
 * their own sites and never sees prices or the company's books.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { closePool } from "@erp/db";

const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

let server: Server;
let base = "";
const T: Record<string, string> = {}; // tokens by person
const U: Record<string, string> = {}; // user ids by person
let A = "", B = "";                   // projects
let siteA = "", siteB = "", vendor = "", cement = "";
const stamp = Date.now();

async function call(path: string, init: RequestInit = {}, who = "owner") {
  const res = await fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(who ? { Authorization: `Bearer ${T[who]}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const post = (path: string, body: unknown, who = "owner") =>
  call(path, { method: "POST", body: JSON.stringify(body) }, who);
const put = (path: string, body: unknown, who = "owner") =>
  call(path, { method: "PUT", body: JSON.stringify(body) }, who);

async function addPerson(key: string, role: string, projectIds: string[]) {
  const email = `${key}-${stamp}@roles.test`;
  const created = await post("/team", { name: `Person ${key}`, email, password: "a long password", role, projectIds });
  expect(created.status).toBe(201);
  U[key] = created.body.userId;
  const login = await post("/auth/login", { email, password: "a long password" }, "");
  expect(login.status).toBe(200);
  T[key] = login.body.accessToken;
}

d("three roles: owner, project manager, site engineer", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => {
        const a = server.address();
        base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
        resolve();
      });
    });
    const reg = await post("/auth/register-org", {
      orgName: "Roles Test Builders", name: "Owner Person",
      email: `owner-${stamp}@roles.test`, password: "a long password",
    }, "");
    T.owner = reg.body.accessToken;
    U.owner = reg.body.userId;

    A = (await post("/projects", { name: "Site A", builtAreaSqFt: 10000, contractValue: 5e7 })).body.id;
    B = (await post("/projects", { name: "Site B", builtAreaSqFt: 20000 })).body.id;
    siteA = (await post(`/projects/${A}/sites`, { name: "A store" })).body.id;
    siteB = (await post(`/projects/${B}/sites`, { name: "B store" })).body.id;
    vendor = (await post("/vendors", { name: "Cement Co" })).body.id;
    cement = (await post("/stock-items", { name: "Cement", unit: "bag" })).body.id;

    await addPerson("pmA", "PROJECT_MANAGER", [A]);
    await addPerson("pmB", "PROJECT_MANAGER", [B]);
    await addPerson("seA", "SITE_ENGINEER", [A]);
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await closePool();
  });

  const po = (projectId: string, qty: number, rate: number, who = "owner") =>
    post("/purchase-orders", {
      projectId, vendorId: vendor,
      lines: [{ description: "Cement", stockItemId: cement, qty, unit: "bag", rate, gstPct: 28 }],
    }, who);

  /* ---------- what a site engineer can see ---------- */

  it("a site engineer cannot open the company books, approvals, roll-ups or bills", async () => {
    for (const path of ["/accounts/trial-balance", "/approvals", "/reports/portfolio",
      "/invoices", `/projects/${A}/rollup`, "/team"]) {
      expect((await call(path, {}, "seA")).status, path).toBe(403);
    }
  });

  it("a site engineer sees quantities on orders but never prices or contract values", async () => {
    await po(A, 100, 400);
    const list = await call("/purchase-orders", {}, "seA");
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    for (const item of list.body.items) {
      expect(item).not.toHaveProperty("total");
      expect(item.items).toContain("100 bag");
    }
    const projects = await call("/projects", {}, "seA");
    expect(projects.body.items.map((p: { id: string }) => p.id)).toEqual([A]);
    expect(projects.body.items[0]).not.toHaveProperty("contractValue");

    const me = await call("/me", {}, "seA");
    expect(me.body.seesPrices).toBe(false);
    expect(me.body.projects).toHaveLength(1);
  });

  it("the schedule of a site you are not on is invisible", async () => {
    expect((await call(`/projects/${A}/schedule`, {}, "seA")).status).toBe(200);
    expect((await call(`/projects/${B}/schedule`, {}, "seA")).status).toBe(404);
    expect((await call(`/projects/${B}/look-ahead`, {}, "pmA")).status).toBe(404);
  });

  /* ---------- purchase orders ---------- */

  it("only managers raise purchase orders, and only on their own sites", async () => {
    expect((await po(A, 10, 400, "seA")).status).toBe(403);
    expect((await po(B, 10, 400, "pmA")).status).toBe(404);
    expect((await po(A, 10, 400, "pmA")).status).toBe(201);
  });

  it("a PM approves orders up to ₹5 L on their own sites; bigger ones need the Owner", async () => {
    const small = (await po(A, 100, 400, "pmA")).body.id;          // ₹40,000
    expect((await post(`/purchase-orders/${small}/approve`, {}, "pmA")).status).toBe(200);

    const big = (await po(A, 2000, 400, "pmA")).body.id;           // ₹8,00,000
    const denied = await post(`/purchase-orders/${big}/approve`, {}, "pmA");
    expect(denied.status).toBe(403);
    expect(denied.body.message).toContain("Owner");
    expect((await post(`/purchase-orders/${big}/approve`, {}, "owner")).status).toBe(200);

    const otherSite = (await po(B, 10, 400)).body.id;
    expect((await post(`/purchase-orders/${otherSite}/approve`, {}, "pmA")).status).toBe(404);
  });

  it("a rejected order is cancelled and cannot be received", async () => {
    const id = (await po(A, 10, 400, "pmA")).body.id;
    expect((await post(`/purchase-orders/${id}/reject`, {}, "pmA")).status).toBe(200);
    const mrn = await post("/stock/mrn", {
      poId: id, siteId: siteA, lines: [{ stockItemId: cement, qty: 10, rate: 400 }],
    }, "seA");
    expect(mrn.status).toBe(409);
  });

  /* ---------- material ---------- */

  it("a site engineer receives and issues material only on their own site", async () => {
    const id = (await po(A, 50, 400)).body.id;
    await post(`/purchase-orders/${id}/approve`, {});
    const mrn = await post("/stock/mrn", {
      poId: id, siteId: siteA, lines: [{ stockItemId: cement, qty: 50, rate: 400 }],
    }, "seA");
    expect(mrn.status).toBe(201);
    expect((await post("/stock/issue",
      { siteId: siteA, projectId: A, stockItemId: cement, qty: 5 }, "seA")).status).toBe(201);
    expect((await post("/stock/issue",
      { siteId: siteB, projectId: B, stockItemId: cement, qty: 1 }, "seA")).status).toBe(404);
    // a store from another project cannot be used to dodge the check
    expect((await post("/stock/issue",
      { siteId: siteB, projectId: A, stockItemId: cement, qty: 1 }, "seA")).status).toBe(400);
  });

  /* ---------- expenses ---------- */

  it("expenses: engineers submit on their sites and see only their own; PMs approve small ones", async () => {
    const mine = await post("/expenses", { projectId: A, description: "Diesel", amount: 2000 }, "seA");
    expect(mine.status).toBe(201);
    expect((await post("/expenses", { projectId: B, description: "Diesel", amount: 2000 }, "seA")).status).toBe(404);
    await post("/expenses", { projectId: A, description: "PM tea", amount: 500 }, "pmA");

    const seList = await call("/expenses", {}, "seA");
    expect(seList.body.items.map((e: { description: string }) => e.description)).toEqual(["Diesel"]);

    expect((await post(`/expenses/${mine.body.id}/approve`, {}, "seA")).status).toBe(403);
    expect((await post(`/expenses/${mine.body.id}/approve`, {}, "pmB")).status).toBe(404);
    expect((await post(`/expenses/${mine.body.id}/approve`, {}, "pmA")).status).toBe(200);

    const big = await post("/expenses", { projectId: A, description: "Crane", amount: 60000 }, "pmA");
    expect((await post(`/expenses/${big.body.id}/approve`, {}, "pmA")).status).toBe(403);
    expect((await post(`/expenses/${big.body.id}/reject`, {}, "pmA")).status).toBe(403);
    expect((await post(`/expenses/${big.body.id}/reject`, {}, "owner")).status).toBe(200);
  });

  /* ---------- team ---------- */

  it("a PM sees only the people on their sites", async () => {
    const team = await call("/team", {}, "pmA");
    expect(team.status).toBe(200);
    const ids = team.body.items.map((m: { userId: string }) => m.userId);
    expect(ids).toContain(U.pmA);
    expect(ids).toContain(U.seA);
    expect(ids).not.toContain(U.pmB);
  });

  it("a PM can move engineers only within their own sites, and cannot touch other PMs", async () => {
    expect((await put(`/team/${U.seA}/projects`, { projectIds: [A, B] }, "pmA")).status).toBe(403);
    expect((await put(`/team/${U.pmB}/projects`, { projectIds: [A] }, "pmA")).status).toBe(403);
    expect((await put(`/team/${U.seA}/projects`, { projectIds: [A] }, "pmA")).status).toBe(200);
    expect((await post("/team", {
      name: "New Person", email: `new-${stamp}@roles.test`, password: "a long password",
      role: "SITE_ENGINEER", projectIds: [A],
    }, "pmA")).status).toBe(403);
  });

  it("the Owner sets anyone's sites with one call", async () => {
    const r = await put(`/team/${U.pmB}/projects`, { projectIds: [A, B] });
    expect(r.status).toBe(200);
    expect(r.body.items.map((p: { id: string }) => p.id).sort()).toEqual([A, B].sort());
    const back = await put(`/team/${U.pmB}/projects`, { projectIds: [B] });
    expect(back.body.items.map((p: { id: string }) => p.id)).toEqual([B]);
  });

  it("only the Owner creates projects and sites", async () => {
    expect((await post("/projects", { name: "Sneaky", builtAreaSqFt: 100 }, "pmA")).status).toBe(403);
    expect((await post(`/projects/${A}/sites`, { name: "x" }, "pmA")).status).toBe(403);
  });

  /* ---------- lists and entry forms ---------- */

  it("pickers: vendors are for managers; materials and a site's stores for anyone on it", async () => {
    const v = await call("/vendors", {}, "pmA");
    expect(v.status).toBe(200);
    expect(v.body.items.some((x: { id: string }) => x.id === vendor)).toBe(true);
    expect((await call("/vendors", {}, "seA")).status).toBe(403);
    expect((await call("/stock-items", {}, "seA")).status).toBe(200);
    const stores = await call(`/projects/${A}/sites`, {}, "seA");
    expect(stores.status).toBe(200);
    // every new project starts with a main store
    expect(stores.body.items.map((x: { name: string }) => x.name).sort()).toEqual(["A store", "Main store"]);
    expect((await call(`/projects/${B}/sites`, {}, "seA")).status).toBe(404);
  });

  it("an engineer receives against an order without ever seeing its rates", async () => {
    const id = (await po(A, 20, 410)).body.id;
    await post(`/purchase-orders/${id}/approve`, {});
    const detail = await call(`/purchase-orders/${id}`, {}, "seA");
    expect(detail.status).toBe(200);
    expect(detail.body.lines[0].qty).toBe(20);
    expect(detail.body.lines[0]).not.toHaveProperty("rate");
    expect((await call(`/purchase-orders/${id}`, {}, "pmA")).body.lines[0].rate).toBe(410);
    // a material that is not on the order cannot be slipped in without a rate
    const other = (await post("/stock-items", { name: `Sand ${stamp}`, unit: "brass" })).body.id;
    expect((await post("/stock/mrn",
      { poId: id, siteId: siteA, lines: [{ stockItemId: other, qty: 1 }] }, "seA")).status).toBe(400);
    expect((await post("/stock/mrn",
      { poId: id, siteId: siteA, lines: [{ stockItemId: cement, qty: 18 }] }, "seA")).status).toBe(201);
  });

  it("site diary entries show who wrote them", async () => {
    expect((await post(`/projects/${A}/daily-logs`,
      { logDate: "2026-12-01", notes: "Slab shuttering", manpowerCount: 22 }, "seA")).status).toBe(201);
    const logs = await call(`/projects/${A}/daily-logs`, {}, "pmA");
    expect(logs.body.items[0]).toMatchObject({ logDate: "2026-12-01", author: "Person seA", manpowerCount: 22 });
    expect((await call(`/projects/${A}/daily-logs`, {}, "pmB")).status).toBe(404);
  });

  it("enquiries: managers log and follow up; only the Owner turns one into a project", async () => {
    const lead = await post("/leads", { name: "Mr Kulkarni", phone: "9800000000", source: "Referral" }, "pmA");
    expect(lead.status).toBe(201);
    expect((await call(`/leads/${lead.body.id}`, { method: "PATCH", body: JSON.stringify({ status: "SITE_VISIT" }) }, "pmA")).status).toBe(200);
    expect((await call("/leads", {}, "seA")).status).toBe(403);
    expect((await post(`/leads/${lead.body.id}/convert`, { projectName: "Kulkarni Bungalow", builtAreaSqFt: 2400 }, "pmA")).status).toBe(403);
    const won = await post(`/leads/${lead.body.id}/convert`, { projectName: "Kulkarni Bungalow", builtAreaSqFt: 2400 });
    expect(won.status).toBe(201);
    const stores = await call(`/projects/${won.body.projectId}/sites`);
    expect(stores.body.items.map((x: { name: string }) => x.name)).toEqual(["Main store"]);
    // a won enquiry is closed
    expect((await call(`/leads/${lead.body.id}`, { method: "PATCH", body: JSON.stringify({ status: "LOST" }) }, "pmA")).status).toBe(404);
  });

  it("the payments register is the Owner's", async () => {
    expect((await call("/payments")).status).toBe(200);
    expect((await call("/payments", {}, "pmA")).status).toBe(403);
  });
});
