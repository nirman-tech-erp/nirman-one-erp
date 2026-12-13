import { Router } from "express";
import {
  AppError, AssignProjectsSchema, CreateMemberSchema, RoleLabels, SetProjectsSchema,
  UpdateMemberSchema, isOrgWide, seesPrices, type Role,
} from "@erp/shared";
import { newId, withGlobal, withTenant } from "@erp/db";
import type pg from "pg";
import { hashPassword } from "../lib/password.js";
import { scopeFor } from "../lib/access.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export { scopeFor };

export const teamRouter = Router();
teamRouter.use(requireAuth);

type Auth = { userId: string; orgId: string; role: Role };

async function membershipOf(c: pg.PoolClient, orgId: string, userId: string) {
  const r = await c.query(
    `SELECT id, role, active FROM memberships WHERE org_id = $1 AND user_id = $2`,
    [orgId, userId],
  );
  if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "That person is not in this company");
  return r.rows[0] as { id: string; role: Role; active: boolean };
}

async function audit(c: pg.PoolClient, auth: Auth, action: string, targetUserId: string, meta: unknown) {
  await c.query(
    `INSERT INTO audit_logs (id, org_id, user_id, action, entity_type, entity_id, meta)
     VALUES ($1,$2,$3,$4,'USER',$5,$6)`,
    [newId(), auth.orgId, auth.userId, action, targetUserId, JSON.stringify(meta)],
  );
}

async function assertProjectsExist(c: pg.PoolClient, projectIds: string[]) {
  for (const projectId of projectIds) {
    const ok = await c.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
    if (!ok.rowCount) throw new AppError(404, "NOT_FOUND", "One of those projects no longer exists");
  }
}

/**
 * Who may change whose sites:
 *  - the Owner: anyone except another Owner (Owners already see every site)
 *  - a Project Manager: only Site Engineers, and only on the PM's own sites
 *  - a Site Engineer: nobody
 * Returns the projects the caller is allowed to add or remove (null = any).
 */
async function assignableProjects(
  c: pg.PoolClient, auth: Auth, target: { role: Role },
): Promise<string[] | null> {
  if (isOrgWide(target.role)) {
    throw new AppError(409, "CONFLICT", "The Owner already sees every project.");
  }
  if (auth.role === "OWNER_ADMIN") return null;
  if (auth.role === "PROJECT_MANAGER" && target.role === "SITE_ENGINEER") {
    return (await scopeFor(c, auth)) ?? [];
  }
  throw new AppError(403, "FORBIDDEN", "You can only put Site Engineers on your own projects");
}

async function projectsOf(c: pg.PoolClient, membershipId: string) {
  const r = await c.query(
    `SELECT p.id, p.code, p.name
       FROM project_access pa JOIN projects p ON p.id = pa.project_id
      WHERE pa.membership_id = $1 ORDER BY p.code`, [membershipId]);
  return r.rows as Array<{ id: string; code: string; name: string }>;
}

/* ---------- list the team ---------- */

/**
 * Owner: everyone in the company.
 * Project Manager: themself plus the people on their projects.
 * Site Engineer: not available.
 */
teamRouter.get("/team", requireRole("OWNER_ADMIN", "PROJECT_MANAGER"), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const items = await withTenant(auth.orgId, async (c) => {
      const scope = await scopeFor(c, auth);
      const r = await c.query(
        `SELECT m.id AS "membershipId", m.user_id AS "userId", u.name, u.email, m.role, m.active,
                COALESCE(json_agg(json_build_object('id', p.id, 'code', p.code, 'name', p.name)
                                  ORDER BY p.code) FILTER (WHERE p.id IS NOT NULL), '[]') AS projects
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN project_access pa ON pa.membership_id = m.id
           LEFT JOIN projects p ON p.id = pa.project_id
          WHERE $1::text[] IS NULL
             OR m.user_id = $2
             OR (m.active  -- switched-off logins are the Owner's business only
                 AND EXISTS (SELECT 1 FROM project_access x
                              WHERE x.membership_id = m.id AND x.project_id = ANY($1)))
          GROUP BY m.id, u.name, u.email
          ORDER BY CASE m.role WHEN 'OWNER_ADMIN' THEN 0 WHEN 'PROJECT_MANAGER' THEN 1 ELSE 2 END, u.name`,
        [scope, auth.userId],
      );
      return r.rows.map(({ membershipId: _m, ...x }) => ({
        ...x,
        roleLabel: RoleLabels[x.role as Role] ?? x.role,
        seesAllProjects: isOrgWide(x.role as Role),
      }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- add someone (Owner only) ---------- */

teamRouter.post("/team", requireRole("OWNER_ADMIN"), async (req, res, next) => {
  try {
    const input = CreateMemberSchema.parse(req.body);
    const auth = req.auth!;
    const pwHash = await hashPassword(input.password);
    const projectIds = isOrgWide(input.role) ? [] : input.projectIds;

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

    await withTenant(auth.orgId, async (c) => {
      const dup = await c.query(
        "SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2", [auth.orgId, created.userId]);
      if (dup.rowCount) throw new AppError(409, "CONFLICT", "That email is already on your team");

      await assertProjectsExist(c, projectIds);
      const membershipId = newId();
      await c.query(
        "INSERT INTO memberships (id, org_id, user_id, role) VALUES ($1,$2,$3,$4)",
        [membershipId, auth.orgId, created.userId, input.role],
      );
      for (const projectId of projectIds) {
        await c.query(
          `INSERT INTO project_access (id, org_id, membership_id, project_id)
           VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [newId(), auth.orgId, membershipId, projectId],
        );
      }
      await audit(c, auth, "team.member_added", created.userId,
        { role: input.role, projects: projectIds.length });
    });

    res.status(201).json({
      userId: created.userId,
      role: input.role,
      roleLabel: RoleLabels[input.role],
      projectsAssigned: projectIds.length,
      seesAllProjects: isOrgWide(input.role),
      existingLoginReused: created.reused,
    });
  } catch (err) { next(err); }
});

/* ---------- change role / deactivate (Owner only) ---------- */

teamRouter.patch("/team/:userId", requireRole("OWNER_ADMIN"), async (req, res, next) => {
  try {
    const input = UpdateMemberSchema.parse(req.body);
    const auth = req.auth!;
    const out = await withTenant(auth.orgId, async (c) => {
      const m = await membershipOf(c, auth.orgId, req.params.userId);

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
      // an Owner sees everything, so a promotion clears the now-meaningless site list
      if (r.rows[0].role === "OWNER_ADMIN") {
        await c.query("DELETE FROM project_access WHERE membership_id = $1", [m.id]);
      }
      await audit(c, auth, "team.member_updated", req.params.userId, input);
      const row = r.rows[0];
      return { ...row, roleLabel: RoleLabels[row.role as Role], seesAllProjects: isOrgWide(row.role) };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/* ---------- project assignment: one person, many sites ---------- */

teamRouter.get(
  "/team/:userId/projects",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const auth = req.auth!;
      const out = await withTenant(auth.orgId, async (c) => {
        const m = await membershipOf(c, auth.orgId, req.params.userId);
        if (isOrgWide(m.role)) {
          const all = await c.query(`SELECT id, code, name FROM projects ORDER BY code`);
          return { seesAllProjects: true, items: all.rows };
        }
        return { seesAllProjects: false, items: await projectsOf(c, m.id) };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/** Replace a person's whole site list — what the Team screen's checkboxes send. */
teamRouter.put(
  "/team/:userId/projects",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = SetProjectsSchema.parse(req.body);
      const auth = req.auth!;
      const out = await withTenant(auth.orgId, async (c) => {
        const m = await membershipOf(c, auth.orgId, req.params.userId);
        const allowed = await assignableProjects(c, auth, m);
        const wanted = [...new Set(input.projectIds)];
        await assertProjectsExist(c, wanted);
        if (allowed && wanted.some((p) => !allowed.includes(p))) {
          throw new AppError(403, "FORBIDDEN", "You can only assign your own projects");
        }
        const current = (await projectsOf(c, m.id)).map((p) => p.id);
        // a PM only touches their own projects; assignments elsewhere stay as they are
        const removable = current.filter((p) => !wanted.includes(p) && (!allowed || allowed.includes(p)));
        const added = wanted.filter((p) => !current.includes(p));
        for (const projectId of removable) {
          await c.query("DELETE FROM project_access WHERE membership_id = $1 AND project_id = $2",
            [m.id, projectId]);
        }
        for (const projectId of added) {
          await c.query(
            `INSERT INTO project_access (id, org_id, membership_id, project_id)
             VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
            [newId(), auth.orgId, m.id, projectId],
          );
        }
        await audit(c, auth, "team.projects_set", req.params.userId,
          { added: added.length, removed: removable.length });
        return { items: await projectsOf(c, m.id) };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

teamRouter.post(
  "/team/:userId/projects",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = AssignProjectsSchema.parse(req.body);
      const auth = req.auth!;
      const out = await withTenant(auth.orgId, async (c) => {
        const m = await membershipOf(c, auth.orgId, req.params.userId);
        const allowed = await assignableProjects(c, auth, m);
        await assertProjectsExist(c, input.projectIds);
        if (allowed && input.projectIds.some((p) => !allowed.includes(p))) {
          throw new AppError(403, "FORBIDDEN", "You can only assign your own projects");
        }
        let assigned = 0;
        for (const projectId of input.projectIds) {
          const r = await c.query(
            `INSERT INTO project_access (id, org_id, membership_id, project_id)
             VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
            [newId(), auth.orgId, m.id, projectId],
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
      const auth = req.auth!;
      const out = await withTenant(auth.orgId, async (c) => {
        const m = await membershipOf(c, auth.orgId, req.params.userId);
        const allowed = await assignableProjects(c, auth, m);
        if (allowed && !allowed.includes(req.params.projectId)) {
          throw new AppError(403, "FORBIDDEN", "You can only change your own projects");
        }
        const r = await c.query(
          "DELETE FROM project_access WHERE membership_id = $1 AND project_id = $2",
          [m.id, req.params.projectId]);
        return { removed: r.rowCount ?? 0 };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/** What the signed-in person can see and do — drives the web app's menus. */
teamRouter.get("/me", async (req, res, next) => {
  try {
    const auth = req.auth!;
    const out = await withTenant(auth.orgId, async (c) => {
      const u = await withGlobal(async (g) => {
        const r = await g.query("SELECT name, email FROM users WHERE id = $1", [auth.userId]);
        return r.rows[0];
      });
      const org = await c.query("SELECT name FROM organizations WHERE id = $1", [auth.orgId]);
      const scope = await scopeFor(c, auth);
      const projects = await c.query(
        `SELECT id, code, name, city FROM projects
          WHERE $1::text[] IS NULL OR id = ANY($1) ORDER BY code`, [scope]);
      return {
        userId: auth.userId, name: u?.name, email: u?.email,
        companyName: org.rows[0]?.name ?? null,
        role: auth.role, roleLabel: RoleLabels[auth.role] ?? auth.role,
        seesAllProjects: scope === null,
        seesPrices: seesPrices(auth.role),
        projectIds: scope,
        projects: projects.rows,
        canAddPeople: auth.role === "OWNER_ADMIN",
        canManageTeam: auth.role === "OWNER_ADMIN" || auth.role === "PROJECT_MANAGER",
      };
    });
    res.json(out);
  } catch (err) { next(err); }
});
