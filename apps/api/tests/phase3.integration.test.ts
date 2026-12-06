import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { geofenceCheck, haversineMeters } from "@erp/shared";
import { closePool, newId, withGlobal, withTenant } from "@erp/db";

describe("geofence math (FR-PRJ-04/05)", () => {
  it("haversine: one degree of latitude ≈ 111.2 km", () => {
    const d = haversineMeters(18.5204, 73.8567, 19.5204, 73.8567);
    expect(d).toBeGreaterThan(110000);
    expect(d).toBeLessThan(112500);
  });
  it("inside / outside a 150 m fence", () => {
    const site = { lat: 18.5204, lng: 73.8567, radiusM: 150 };
    expect(geofenceCheck(site, { lat: 18.5205, lng: 73.8568 })).toBe(true); // ~15 m
    expect(geofenceCheck(site, { lat: 18.53, lng: 73.86 })).toBe(false); // ~1.1 km
  });
  it("advisory null when fence or coords missing — never a hard reject", () => {
    expect(geofenceCheck({ lat: null, lng: null, radiusM: null }, { lat: 1, lng: 1 })).toBeNull();
    expect(geofenceCheck({ lat: 18.5, lng: 73.8, radiusM: 100 }, {})).toBeNull();
  });
});

const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

const org = newId();
let projectId = "";

d("phase 3 tables: idempotent offline replay + RLS", () => {
  beforeAll(async () => {
    await withGlobal((c) =>
      c.query("INSERT INTO organizations (id, name) VALUES ($1,'P3 Org')", [org]),
    );
    projectId = newId();
    await withTenant(org, (c) =>
      c.query(
        "INSERT INTO projects (id, org_id, code, name, built_area_sqft) VALUES ($1,$2,'PRJ-P3-0001','P3',1000)",
        [projectId, org],
      ),
    );
  });
  afterAll(async () => closePool());

  it("replaying the same clientRef inserts exactly one daily log", async () => {
    const ref = crypto.randomUUID();
    const insert = (c: import("pg").PoolClient) =>
      c.query(
        `INSERT INTO daily_logs (id, org_id, project_id, author_id, log_date, notes, client_ref, offline_synced)
         VALUES ($1,$2,$3,'u1','2026-07-08','slab done',$4,true)
         ON CONFLICT (client_ref) DO NOTHING RETURNING id`,
        [newId(), org, projectId, ref],
      );
    const first = await withTenant(org, insert);
    const second = await withTenant(org, insert);
    expect(first.rowCount).toBe(1);
    expect(second.rowCount).toBe(0);
    const count = await withTenant(org, async (c) => {
      const r = await c.query("SELECT count(*)::int AS n FROM daily_logs WHERE client_ref = $1", [ref]);
      return r.rows[0].n;
    });
    expect(count).toBe(1);
  });

  it("time entries are tenant-isolated like everything else", async () => {
    await withTenant(org, (c) =>
      c.query(
        `INSERT INTO time_entries (id, org_id, project_id, user_id, clock_in_at, geofence_ok)
         VALUES ($1,$2,$3,'u1',now(),true)`,
        [newId(), org, projectId],
      ),
    );
    const other = newId();
    await withGlobal((c) => c.query("INSERT INTO organizations (id,name) VALUES ($1,'Other')", [other]));
    const leaked = await withTenant(other, async (c) => {
      const r = await c.query("SELECT id FROM time_entries");
      return r.rows.length;
    });
    expect(leaked).toBe(0);
  });
});
