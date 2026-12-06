import { Router } from "express";
import {
  AppError, AssignProjectsSchema, CreateMemberSchema, RoleLabels,
  UpdateMemberSchema, isOrgWide, type Role,
} from "@erp/shared";
import { newId, withGlobal, withTenant } from "@erp/db";
import type pg from "pg";
import { hashPassword } from "../lib/password.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const teamRouter = Router();
teamRouter.use(requireAuth);

/**
 * Which projects this person may touch. Owners and accountants get the
 * whole company; everyone else only what they have been put on. Returns
 * null to mean "no restriction".
 */
export async function scopeFor(
  c: pg.PoolClient,
  auth: { userId: string; role: Role },
): Promise<string[] | null> {
  if (isOrgWide(auth.role)) return null;
  const r = await c.query(
    `SELECT pa.project_id AS id
       FROM project_access pa JOIN memberships m ON m.id = pa.membership_id
      WHERE m.user_id = $1 AND m.active`,
    [auth.userId],
  );
  return r.rows.map((x) => x.id as string);
}

async function membershipOf(c: pg.PoolClient, orgId: string, userId: string) {
  const r = await c.query(
    `SELECT id, role, active FROM memberships WHERE org_id = $1 AND user_id = $2`,
    [orgId, userId],
  );
  if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "That person is not in this company");
  return r.rows[0] as { id: string; role: Role; active: boolean };
}

/* ---------- list the team ---------- */

teamRouter.get("/team", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT m.user_id AS "userId", u.name, u.email, m.role, m.active,
                COUNT(pa.id)::int AS "projectCount"
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN project_access pa ON pa.membership_id = m.id
          GROUP BY m.user_id, u.name, u.email, m.role, m.active
          ORDER BY u.name`,
      );
      return r.rows.map((x) => ({
        ...x,
        roleLabel: RoleLabels[x.role as Role] ?? x.role,
        seesAllProjects: isOrgWide(x.role as Role),
      }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- add someone ---------- */

teamRouter.post("/team", requireRole("OWNER_ADMIN"), async (req, res, next) => {
  try {
    const input = CreateMemberSchema.parse(req.body);
    const { orgId } = req.auth!;
    const pwHash = await hashPassword(input.password);

    const created = await withGlobal(async (c) => {
      const existing = await c.query("SELECT id FROM users WHERE email = $1", [input.email]);
      if (existing.rowCount) {
        // person already exists (maybe in another company) — reuse the login
        return { userId: existing.rows[0].id as string, reused: true };
      }
      const userId = newId();
      await c.query(
        "INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4)",
        [userId, input.email, input.name, pwHash],
      );
      return { userId, reused: false };
    });

    await withTenant(orgId, async (c) => {
      const dup = await c.query(
        "SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2", [orgId, created.userId]);
      if (dup.rowCount) throw new AppError(409, "CONFLICT", "That email is already on your team");

      const membershipId = newId();
      await c.query(
        "INSERT INTO memberships (id, org_id, user_id, role) VALUES ($1,$2,$3,$4)",
        [membershipId, orgId, created.userId, input.role],
      );
      for (const projectId of input.projectIds) {
        const ok = await c.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
        if (!ok.rowCount) throw new AppError(404, "NOT_FOUND", `Project ${projectId} not found`);
        await c.query(
          `INSERT INTO project_access (id, org_id, membership_id, project_id)
           VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [newId(), orgId, membershipId, projectId],
        );
      }
      await c.query(
        `INSERT INTO audit_logs (id, org_id, user_id, action, entity_type, entity_id, meta)
         VALUES ($1,$2,$3,'team.member_added','USER',$4,$5)`,
        [newId(), orgId, req.auth!.userId, created.userId,
         JSON.stringify({ role: input.role, projects: input.projectIds.length })],
      );
    });

    res.status(201).json({
      userId: created.userId,
      role: input.role,
      roleLabel: RoleLabels[input.role],
      projectsAssigned: input.projectIds.length,
      seesAllProjects: isOrgWide(input.role),
      existingLoginReused: created.reused,
    });
  } catch (err) { next(err); }
});

/* ---------- change role / deactivate ---------- */

teamRouter.patch("/team/:userId", requireRole("OWNER_ADMIN"), async (req, res, next) => {
  try {
    const input = UpdateMemberSchema.parse(req.body);
    const { orgId, userId: actorId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const m = await membershipOf(c, orgId, req.params.userId);

      // never let the last owner remove their own access
      if (m.role === "OWNER_ADMIN" && (input.role && input.role !== "OWNER_ADMIN" || input.active === false)) {
        const owners = await c.query(
          "SELECT count(*)::int AS n FROM memberships WHERE role = 'OWNER_ADMIN' AND active");
        if (owners.rows[0].n <= 1) {
          throw new AppError(409, "CONFLICT",
            "This is the only owner — make someone else an owner first.");
        }
      }
      const r = await c.query(
        `UPDATE memberships SET role = COALESCE($2, role), active = COALESCE($3, active)
          WHERE id = $1 RETURNING role, active`,
        [m.id, input.role ?? null, input.active ?? null],
      );
      await c.query(
        `INSERT INTO audit_logs (id, org_id, user_id, action, entity_type, entity_id, meta)
         VALUES ($1,$2,$3,'team.member_updated','USER',$4,$5)`,
        [newId(), orgId, actorId, req.params.userId, JSON.stringify(input)],
      );
      const row = r.rows[0];
      return { ...row, roleLabel: RoleLabels[row.role as Role], seesAllProjects: isOrgWide(row.role) };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/* ---------- project assignment: one person, many sites ---------- */

teamRouter.get("/team/:userId/projects", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const m = await membershipOf(c, orgId, req.params.userId);
      if (isOrgWide(m.role)) {
        const all = await c.query(`SELECT id, code, name FROM projects ORDER BY code`);
        return { seesAllProjects: true, items: all.rows };
      }
      const r = await c.query(
        `SELECT p.id, p.code, p.name
           FROM project_access pa JOIN projects p ON p.id = pa.project_id
          WHERE pa.membership_id = $1 ORDER BY p.code`, [m.id]);
      return { seesAllProjects: false, items: r.rows };
    });
    res.json(out);
  } catch (err) { next(err); }
});

teamRouter.post(
  "/team/:userId/projects",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = AssignProjectsSchema.parse(req.body);
      const { orgId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        const m = await membershipOf(c, orgId, req.params.userId);
        if (isOrgWide(m.role)) {
          return { assigned: 0, note: `${RoleLabels[m.role]} already sees every project.` };
        }
        let assigned = 0;
        for (const projectId of input.projectIds) {
          const ok = await c.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
          if (!ok.rowCount) throw new AppError(404, "NOT_FOUND", `Project ${projectId} not found`);
          const r = await c.query(
            `INSERT INTO project_access (id, org_id, membership_id, project_id)
             VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
            [newId(), orgId, m.id, projectId],
          );
          assigned += r.rowCount ?? 0;
        }
        return { assigned };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

teamRouter.delete(
  "/team/:userId/projects/:projectId",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const { orgId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        const m = await membershipOf(c, orgId, req.params.userId);
        const r = await c.query(
          "DELETE FROM project_access WHERE membership_id = $1 AND project_id = $2",
          [m.id, req.params.projectId]);
        return { removed: r.rowCount ?? 0 };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/** What the signed-in person can see and do — drives the UI. */
teamRouter.get("/me", async (req, res, next) => {
  try {
    const { orgId, userId, role } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const u = await withGlobal(async (g) => {
        const r = await g.query("SELECT name, email FROM users WHERE id = $1", [userId]);
        return r.rows[0];
      });
      const scope = await scopeFor(c, { userId, role });
      return {
        userId, name: u?.name, email: u?.email,
        role, roleLabel: RoleLabels[role] ?? role,
        seesAllProjects: scope === null,
        projectIds: scope,
        canAddPeople: role === "OWNER_ADMIN",
      };
    });
    res.json(out);
  } catch (err) { next(err); }
});
