import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, newId, withGlobal, withTenant } from "@erp/db";

// Runs only when DATABASE_URL points at a migrated Postgres reachable
// as the RLS-constrained app_user (never a superuser — superusers
// bypass RLS and would make these tests meaningless).
const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

const orgA = newId();
const orgB = newId();
let projectA = "";

d("tenant isolation via RLS (ADR-002)", () => {
  beforeAll(async () => {
    await withGlobal(async (c) => {
      await c.query("INSERT INTO organizations (id, name) VALUES ($1,'Org A'),($2,'Org B')", [orgA, orgB]);
    });
    projectA = newId();
    await withTenant(orgA, (c) =>
      c.query(
        "INSERT INTO projects (id, org_id, code, name, built_area_sqft) VALUES ($1,$2,'PRJ-T-0001','A Tower',1000)",
        [projectA, orgA],
      ),
    );
    await withTenant(orgB, (c) =>
      c.query(
        "INSERT INTO projects (id, org_id, code, name, built_area_sqft) VALUES ($1,$2,'PRJ-T-0001','B Mall',2000)",
        [newId(), orgB],
      ),
    );
  });

  afterAll(async () => {
    await closePool();
  });

  it("tenant A sees only its own projects — even with no WHERE clause", async () => {
    const rows = await withTenant(orgA, async (c) => {
      const r = await c.query("SELECT id, name FROM projects");
      return r.rows;
    });
    expect(rows.map((r: { name: string }) => r.name)).toEqual(["A Tower"]);
  });

  it("tenant B cannot read tenant A's project by id", async () => {
    const rows = await withTenant(orgB, async (c) => {
      const r = await c.query("SELECT id FROM projects WHERE id = $1", [projectA]);
      return r.rows;
    });
    expect(rows).toHaveLength(0);
  });

  it("a query with NO tenant context sees zero rows", async () => {
    const rows = await withGlobal(async (c) => {
      const r = await c.query("SELECT id FROM projects");
      return r.rows;
    });
    expect(rows).toHaveLength(0);
  });

  it("writing a row for another tenant is rejected by WITH CHECK", async () => {
    await expect(
      withTenant(orgB, (c) =>
        c.query(
          "INSERT INTO projects (id, org_id, code, name, built_area_sqft) VALUES ($1,$2,'PRJ-X-0001','Forged',10)",
          [newId(), orgA],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("tenant A cannot UPDATE across the fence", async () => {
    const res = await withTenant(orgB, async (c) => {
      const r = await c.query("UPDATE projects SET name = 'Hacked' WHERE id = $1", [projectA]);
      return r.rowCount;
    });
    expect(res).toBe(0);
    const check = await withTenant(orgA, async (c) => {
      const r = await c.query("SELECT name FROM projects WHERE id = $1", [projectA]);
      return r.rows[0].name;
    });
    expect(check).toBe("A Tower");
  });
});
