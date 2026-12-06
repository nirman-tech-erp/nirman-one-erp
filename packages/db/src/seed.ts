// Seeds the three prototype projects into a fresh org. Run after migrate:
//   DATABASE_URL=... tsx packages/db/src/seed.ts
import { withGlobal, withTenant, newId, closePool } from "./client.js";

const orgId = newId();
await withGlobal(async (c) => {
  await c.query(
    "INSERT INTO organizations (id, name, gstin) VALUES ($1,$2,$3)",
    [orgId, "Acme Constructions Pvt Ltd", "27AAACA1234A1Z5"],
  );
});
await withTenant(orgId, async (c) => {
  const rows: Array<[string, string, string, number, number]> = [
    ["PRJ-2026-0001", "Shree Residency — Tower B", "Pune", 42000, 92000000],
    ["PRJ-2026-0002", "Galaxy Business Park — Ph 1", "Ahmedabad", 68000, 158000000],
    ["PRJ-2026-0003", "Kaveri Villas (12 units)", "Mysuru", 26400, 61000000],
  ];
  for (const [code, name, city, area, value] of rows) {
    await c.query(
      `INSERT INTO projects (id, org_id, code, name, city, built_area_sqft, contract_value)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [newId(), orgId, code, name, city, area, value],
    );
  }
});
console.log("Seeded org", orgId);
await closePool();
