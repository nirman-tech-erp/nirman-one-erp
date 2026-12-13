/**
 * Site-level access, in one place.
 *
 * The Owner sees every project. Project Managers and Site Engineers only see
 * the projects they have been put on (project_access). Every route that reads
 * or writes project data goes through these helpers, so hiding a menu item in
 * the web app is never the only thing standing between a person and a site.
 */
import type { NextFunction, Request, Response } from "express";
import type pg from "pg";
import { AppError, isOrgWide, type Role } from "@erp/shared";
import { withTenant } from "@erp/db";

type Auth = { userId: string; role: Role; orgId?: string };

/**
 * Which projects this person may touch. Returns null to mean "no
 * restriction" (the Owner).
 */
export async function scopeFor(c: pg.PoolClient, auth: Auth): Promise<string[] | null> {
  if (isOrgWide(auth.role)) return null;
  const r = await c.query(
    `SELECT pa.project_id AS id
       FROM project_access pa JOIN memberships m ON m.id = pa.membership_id
      WHERE m.user_id = $1 AND m.active`,
    [auth.userId],
  );
  return r.rows.map((x) => x.id as string);
}

export async function canAccessProject(c: pg.PoolClient, auth: Auth, projectId: string) {
  const scope = await scopeFor(c, auth);
  return scope === null || scope.includes(projectId);
}

/**
 * Throws 404 — not 403 — for a project outside the person's sites, so the
 * response does not even confirm that the project exists.
 */
export async function assertProjectAccess(c: pg.PoolClient, auth: Auth, projectId: string) {
  const exists = await c.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
  if (!exists.rowCount || !(await canAccessProject(c, auth, projectId))) {
    throw new AppError(404, "NOT_FOUND", "Project not found");
  }
}

const PROJECT_OF: Record<string, string> = {
  PROJECT: "SELECT id AS p FROM projects WHERE id = $1",
  SITE: "SELECT project_id AS p FROM sites WHERE id = $1",
  TASK: "SELECT project_id AS p FROM tasks WHERE id = $1",
  EXPENSE: "SELECT project_id AS p FROM expenses WHERE id = $1",
  PURCHASE_ORDER: "SELECT project_id AS p FROM purchase_orders WHERE id = $1",
  TIME_ENTRY: "SELECT project_id AS p FROM time_entries WHERE id = $1",
  DAILY_LOG: "SELECT project_id AS p FROM daily_logs WHERE id = $1",
  WORKER: "SELECT project_id AS p FROM workers WHERE id = $1",
  INVOICE: "SELECT project_id AS p FROM invoices WHERE id = $1",
  INSPECTION_ITEM: `SELECT ic.project_id AS p FROM inspection_items ii
                      JOIN inspection_checklists ic ON ic.id = ii.checklist_id WHERE ii.id = $1`,
};

/** Look up which project a record belongs to, and check the person may touch it. */
export async function assertEntityAccess(
  c: pg.PoolClient, auth: Auth, entityType: keyof typeof PROJECT_OF | string, id: string,
  notFound = "Not found",
): Promise<string> {
  const sql = PROJECT_OF[entityType];
  if (!sql) throw new AppError(400, "VALIDATION", `Unknown record type ${entityType}`);
  const r = await c.query(sql, [id]);
  const projectId = r.rows[0]?.p as string | undefined;
  if (!projectId || !(await canAccessProject(c, auth, projectId))) {
    throw new AppError(404, "NOT_FOUND", notFound);
  }
  return projectId;
}

/**
 * router.param("projectId", guardProjectParam) — every route on that router
 * with :projectId in its path is checked before the handler runs.
 */
export async function guardProjectParam(
  req: Request, _res: Response, next: NextFunction, projectId: string,
) {
  try {
    const auth = req.auth;
    if (!auth) return next(new AppError(401, "UNAUTHORIZED", "Not authenticated"));
    await withTenant(auth.orgId, (c) => assertProjectAccess(c, auth, projectId));
    next();
  } catch (err) {
    next(err);
  }
}
