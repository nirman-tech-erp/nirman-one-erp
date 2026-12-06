import pg from "pg";
import crypto from "node:crypto";

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  }
  return pool;
}

export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Every tenant-scoped query runs inside this wrapper: a transaction
 * that sets the RLS GUC first. With FORCE ROW LEVEL SECURITY and a
 * NOBYPASSRLS role, a query outside withTenant simply sees no rows —
 * defence in depth beneath the application layer (ADR-002).
 */
export async function withTenant<T>(
  orgId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Non-tenant tables only (users, organizations, refresh_tokens). */
export async function withGlobal<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Pre-tenant, self-scoped reads (e.g. "which orgs am I in?" at login).
 * Backed by the self_membership_read RLS policy.
 */
export async function withUser<T>(
  userId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** PO-2026-0001 style refs, incremented atomically inside the caller's tenant txn. */
export async function nextRef(
  client: pg.PoolClient,
  orgId: string,
  entity: string,
  year: number,
): Promise<number> {
  const res = await client.query(
    `INSERT INTO ref_sequences (id, org_id, entity, year, next)
     VALUES ($1, $2, $3, $4, 2)
     ON CONFLICT (org_id, entity, year)
     DO UPDATE SET next = ref_sequences.next + 1
     RETURNING next - 1 AS n`,
    [newId(), orgId, entity, year],
  );
  return res.rows[0].n as number;
}

export async function closePool(): Promise<void> {
  if (pool) await pool.end();
  pool = null;
}
