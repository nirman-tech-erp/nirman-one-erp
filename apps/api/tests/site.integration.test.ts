/**
 * Daily site work: attendance, photos, corrections and part payments.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { indiaToday } from "@erp/shared";
import { createApp } from "../src/app.js";
import { closePool } from "@erp/db";

const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

let server: Server;
let base = "";
const T: Record<string, string> = {};
let A = "", B = "", vendor = "", cement = "";
const stamp = Date.now();

const dayOffset = (n: number) =>
  new Date(Date.parse(indiaToday() + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

async function call(path: string, init: RequestInit = {}, who = "owner") {
  const res = await fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: {
      ...(init.body instanceof Uint8Array ? {} : { "Content-Type": "application/json" }),
      ...(who ? { Authorization: `Bearer ${T[who]}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const type = res.headers.get("content-type") ?? "";
  return {
    status: res.status, type,
    body: type.includes("json") ? await res.json() : await res.arrayBuffer(),
  } as { status: number; type: string; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const post = (p: string, b: unknown, who = "owner") => call(p, { method: "POST", body: JSON.stringify(b) }, who);
const put = (p: string, b: unknown, who = "owner") => call(p, { method: "PUT", body: JSON.stringify(b) }, who);
const patch = (p: string, b: unknown, who = "owner") => call(p, { method: "PATCH", body: JSON.stringify(b) }, who);
const del = (p: string, who = "owner") => call(p, { method: "DELETE" }, who);

async function addPerson(key: string, role: string, projectIds: string[]) {
  const email = `${key}-${stamp}@site.test`;
  expect((await post("/team", { name: `Person ${key}`, email, password: "a long password", role, projectIds })).status).toBe(201);
  T[key] = (await post("/auth/login", { email, password: "a long password" }, "")).body.accessToken;
}

// a 1×1 JPEG is enough to prove bytes go in and come back out unchanged
const JPEG = Uint8Array.from(Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP////////////////////////////////////////////////////////////////////////////////////8AAAsIAAEAAQEBEQD/xAAUAAEAAAAAAAAAAAAAAAAAAAAI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwBH/9k=",
  "base64"));

d("site work: attendance, photos, corrections, part payments", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
    await new Promise<void>((resolve) => {
      server = createApp().listen(0, () => {
        const a = server.address();
        base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
        resolve();
      });
    });
    T.owner = (await post("/auth/register-org", {
      orgName: "Site Test Builders", name: "Owner Person",
      email: `owner-${stamp}@site.test`, password: "a long password",
    }, "")).body.accessToken;
    A = (await post("/projects", { name: "Site A", builtAreaSqFt: 10000 })).body.id;
    B = (await post("/projects", { name: "Site B", builtAreaSqFt: 10000 })).body.id;
    vendor = (await post("/vendors", { name: "Cement Co" })).body.id;
    cement = (await post("/stock-items", { name: "Cement", unit: "bag" })).body.id;
    await addPerson("pm", "PROJECT_MANAGER", [A]);
    await addPerson("se", "SITE_ENGINEER", [A]);
    await addPerson("seB", "SITE_ENGINEER", [B]);
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await closePool();
  });

  /* ---------- attendance ---------- */

  it("engineers add workers but never set or see wages", async () => {
    const w = await post(`/projects/${A}/workers`, { name: "Ramesh", trade: "Mason", dailyWage: 900 }, "se");
    expect(w.status).toBe(201);
    expect(w.body).not.toHaveProperty("dailyWage");
    const list = await call(`/projects/${A}/workers`, {}, "pm");
    expect(list.body.items[0]).toMatchObject({ name: "Ramesh", dailyWage: null }); // engineer's wage ignored
    expect((await patch(`/workers/${w.body.id}`, { dailyWage: 950 }, "se")).status).toBe(403);
    expect((await patch(`/workers/${w.body.id}`, { dailyWage: 950 }, "pm")).body.dailyWage).toBe(950);
    expect((await call(`/projects/${A}/workers`, {}, "seB")).status).toBe(404);
  });

  it("a day's register is saved, corrected, and summed over 30 days with wages for managers", async () => {
    const helper = (await post(`/projects/${A}/workers`, { name: "Suresh", trade: "Helper", dailyWage: 600 }, "pm")).body.id;
    const mason = (await call(`/projects/${A}/workers`, {}, "pm")).body.items.find((w: { name: string }) => w.name === "Ramesh").id;
    const today = indiaToday();
    expect((await put(`/projects/${A}/attendance`, {
      date: today, marks: [{ workerId: mason, status: "P", overtimeHours: 2 }, { workerId: helper, status: "A" }],
    }, "se")).status).toBe(200);
    // corrected the same day: the helper turned up after lunch
    await put(`/projects/${A}/attendance`, { date: today, marks: [{ workerId: helper, status: "H" }] }, "se");
    await put(`/projects/${A}/attendance`, { date: dayOffset(-1), marks: [{ workerId: mason, status: "P" }] }, "se");

    const day = await call(`/projects/${A}/attendance?date=${today}`, {}, "se");
    expect(day.body).toMatchObject({ present: 1, half: 1, absent: 0, markedBy: "Person se" });

    const sum = await call(`/projects/${A}/attendance/summary?days=30`, {}, "pm");
    expect(sum.body.dates).toHaveLength(30);
    expect(sum.body.dates[29]).toBe(today);
    const r = sum.body.workers.find((w: { name: string }) => w.name === "Ramesh");
    expect(r).toMatchObject({ present: 2, manDays: 2, overtimeHours: 2, dailyWage: 950 });
    expect(r.wages).toBeCloseTo(2 * 950 + 2 * (950 / 8), 2);
    expect(sum.body.totals.manDays).toBe(2.5);
    const seSum = await call(`/projects/${A}/attendance/summary`, {}, "se");
    expect(seSum.body.workers[0]).not.toHaveProperty("wages");
    expect(seSum.body.totals).not.toHaveProperty("wages");
  });

  it("no future days; engineers only today and yesterday; never another site's workers", async () => {
    const w = (await call(`/projects/${A}/workers`, {}, "pm")).body.items[0].id;
    expect((await put(`/projects/${A}/attendance`, { date: dayOffset(1), marks: [{ workerId: w, status: "P" }] }, "pm")).status).toBe(400);
    expect((await put(`/projects/${A}/attendance`, { date: dayOffset(-3), marks: [{ workerId: w, status: "P" }] }, "se")).status).toBe(403);
    expect((await put(`/projects/${A}/attendance`, { date: dayOffset(-3), marks: [{ workerId: w, status: "P" }] }, "pm")).status).toBe(200);
    const bWorker = (await post(`/projects/${B}/workers`, { name: "Other", trade: "Helper" })).body.id;
    expect((await put(`/projects/${A}/attendance`, { date: indiaToday(), marks: [{ workerId: bWorker, status: "P" }] }, "pm")).status).toBe(400);
    expect((await put(`/projects/${B}/attendance`, { date: indiaToday(), marks: [{ workerId: bWorker, status: "P" }] }, "se")).status).toBe(404);
  });

  it("today's headcount covers only your own sites", async () => {
    const all = await call("/attendance/today");
    expect(all.body.items.map((x: { name: string }) => x.name).sort()).toEqual(["Site A", "Site B"]);
    const mine = await call("/attendance/today", {}, "pm");
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({ name: "Site A", present: 1, half: 1 });
  });

  /* ---------- photos ---------- */

  it("a finished-work photo is stored, required for completion, and visible only on that site", async () => {
    const task = (await post(`/projects/${A}/tasks`, { title: "Slab", durationDays: 5, requiresPhoto: true }, "pm")).body.id;
    expect((await patch(`/tasks/${task}/progress`, { progressPct: 100 }, "se")).status).toBe(400);
    const up = await call(`/documents/upload?entityType=TASK&entityId=${task}&fileName=slab.jpg`,
      { method: "POST", body: JPEG, headers: { "Content-Type": "image/jpeg" } }, "se");
    expect(up.status).toBe(201);
    expect((await patch(`/tasks/${task}/progress`, { progressPct: 100, completionPhotoDocId: up.body.id }, "se")).status).toBe(200);
    const img = await call(`/documents/${up.body.id}/content`, {}, "pm");
    expect(img.status).toBe(200);
    expect(img.type).toBe("image/jpeg");
    expect(Buffer.from(img.body).equals(Buffer.from(JPEG))).toBe(true);
    expect((await call(`/documents/${up.body.id}/content`, {}, "seB")).status).toBe(404);
    // not a picture, or a record on someone else's site: refused
    expect((await call(`/documents/upload?entityType=TASK&entityId=${task}`,
      { method: "POST", body: "hello", headers: { "Content-Type": "text/plain" } }, "se")).status).toBe(400);
    expect((await call(`/documents/upload?entityType=TASK&entityId=${task}`,
      { method: "POST", body: JPEG, headers: { "Content-Type": "image/jpeg" } }, "seB")).status).toBe(404);
  });

  it("a bill photo attaches to its expense", async () => {
    const e = (await post("/expenses", { projectId: A, description: "Diesel", amount: 2500 }, "se")).body.id;
    const up = await call(`/documents/upload?entityType=EXPENSE&entityId=${e}`,
      { method: "POST", body: JPEG, headers: { "Content-Type": "image/jpeg" } }, "se");
    const mine = (await call("/expenses", {}, "se")).body.items.find((x: { id: string }) => x.id === e);
    expect(mine.receiptDocId).toBe(up.body.id);
  });

  /* ---------- corrections ---------- */

  it("pending expenses: the submitter or a manager fixes or withdraws them; decided ones are locked", async () => {
    const e = (await post("/expenses", { projectId: A, description: "Nails", amount: 800 }, "se")).body.id;
    expect((await patch(`/expenses/${e}`, { amount: 850, description: "Nails 3 inch" }, "se")).status).toBe(200);
    const other = (await post("/expenses", { projectId: A, description: "Rope", amount: 300 }, "pm")).body.id;
    expect((await patch(`/expenses/${other}`, { amount: 1 }, "se")).status).toBe(403);
    await post(`/expenses/${e}/approve`, {}, "pm");
    expect((await patch(`/expenses/${e}`, { amount: 1 }, "pm")).status).toBe(409);
    expect((await del(`/expenses/${e}`, "pm")).status).toBe(409);
    expect((await del(`/expenses/${other}`, "pm")).status).toBe(200);
  });

  it("draft orders can be edited or deleted; approved ones cannot", async () => {
    const line = { description: "Cement", stockItemId: cement, qty: 10, unit: "bag", rate: 400 };
    const po = (await post("/purchase-orders", { projectId: A, vendorId: vendor, lines: [line] }, "pm")).body.id;
    expect((await patch(`/purchase-orders/${po}`, { lines: [{ ...line, qty: 25 }] }, "pm")).status).toBe(200);
    expect((await call(`/purchase-orders/${po}`, {}, "pm")).body.lines[0].qty).toBe(25);
    expect((await patch(`/purchase-orders/${po}`, { notes: "x" }, "se")).status).toBe(403);
    await post(`/purchase-orders/${po}/approve`, {}, "pm");
    expect((await patch(`/purchase-orders/${po}`, { notes: "x" }, "pm")).status).toBe(409);
    expect((await del(`/purchase-orders/${po}`, "pm")).status).toBe(409);
    const draft = (await post("/purchase-orders", { projectId: A, vendorId: vendor, lines: [line] }, "pm")).body.id;
    expect((await del(`/purchase-orders/${draft}`, "pm")).status).toBe(200);
    expect((await call(`/purchase-orders/${draft}`, {}, "pm")).status).toBe(404);
  });

  it("tasks, diary entries and projects can be corrected by the right people", async () => {
    const t = (await post(`/projects/${A}/tasks`, { title: "Plaster", durationDays: 4 }, "pm")).body.id;
    expect((await patch(`/tasks/${t}`, { title: "Internal plaster", durationDays: 6 }, "pm")).status).toBe(200);
    expect((await patch(`/tasks/${t}`, { title: "x" }, "se")).status).toBe(403);
    expect((await del(`/tasks/${t}`, "pm")).status).toBe(200);

    const log = (await post(`/projects/${A}/daily-logs`, { logDate: indiaToday(), notes: "Rain" }, "pm")).body.id;
    expect((await patch(`/daily-logs/${log}`, { notes: "Heavy rain" }, "se")).status).toBe(403); // not their entry
    expect((await patch(`/daily-logs/${log}`, { notes: "Heavy rain, work stopped" }, "pm")).status).toBe(200);
    expect((await del(`/daily-logs/${log}`, "pm")).status).toBe(200);

    expect((await patch(`/projects/${A}`, { city: "Pune", builtAreaSqFt: 12000 })).status).toBe(200);
    expect((await patch(`/projects/${A}`, { city: "Mumbai" }, "pm")).status).toBe(403);
  });

  /* ---------- part payments ---------- */

  it("bills move from submitted to partly paid to paid, and only an unpaid bill can be cancelled", async () => {
    const inv = (await post("/invoices", { projectId: A, type: "TAX_INVOICE", placeOfSupply: "27", workValue: 100000 }, "pm")).body;
    expect(inv.total).toBe(118000);
    const pay = (amount: number) => post("/payments", { direction: "RECEIPT", invoiceId: inv.id, amount });
    expect((await pay(50000)).status).toBe(201);
    let row = (await call("/invoices")).body.items.find((x: { id: string }) => x.id === inv.id);
    expect(row).toMatchObject({ status: "PARTLY_PAID", paid: 50000, balance: 68000 });
    expect((await pay(70000)).status).toBe(400); // more than is due
    expect((await post(`/invoices/${inv.id}/cancel`, {})).status).toBe(409);
    expect((await pay(68000)).status).toBe(201);
    row = (await call("/invoices")).body.items.find((x: { id: string }) => x.id === inv.id);
    expect(row).toMatchObject({ status: "PAID", balance: 0 });
    expect((await pay(1)).status).toBe(409);

    const wrong = (await post("/invoices", { projectId: A, type: "TAX_INVOICE", placeOfSupply: "27", workValue: 5000 }, "pm")).body.id;
    expect((await post(`/invoices/${wrong}/cancel`, {}, "pm")).status).toBe(403);
    expect((await post(`/invoices/${wrong}/cancel`, {})).status).toBe(200);
    expect((await call("/accounts/trial-balance")).body.balanced).toBe(true);
  });
});
