import { Router } from "express";
import { AppError, LeadConvertSchema, LeadSchema, LeadUpdateSchema, formatRef } from "@erp/shared";
import { newId, nextRef, withTenant } from "@erp/db";
import { requireAuth, requireRole } from "../middleware/auth.js";

export const leadsRouter = Router();
// sales pipeline: Owner and Project Managers only
leadsRouter.use(requireAuth, requireRole("OWNER_ADMIN", "PROJECT_MANAGER"));

/** POST / — capture an inquiry (FR-PRJ-07). */
leadsRouter.post("/", async (req, res, next) => {
  try {
    const input = LeadSchema.parse(req.body);
    const { orgId } = req.auth!;
    const lead = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `INSERT INTO leads (id, org_id, name, phone, source, notes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, status`,
        [newId(), orgId, input.name, input.phone ?? null, input.source ?? null, input.notes ?? null],
      );
      return r.rows[0];
    });
    res.status(201).json(lead);
  } catch (err) { next(err); }
});

/** GET / */
leadsRouter.get("/", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT id, name, phone, source, status, notes, project_id AS "projectId",
                created_at AS "createdAt"
           FROM leads ORDER BY created_at DESC LIMIT 100`,
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/** PATCH /:id — move an enquiry along (contacted, site visit, negotiation, lost). */
leadsRouter.patch("/:id", async (req, res, next) => {
  try {
    const input = LeadUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `UPDATE leads SET status = COALESCE($2, status), notes = COALESCE($3, notes),
                name = COALESCE($4, name), phone = COALESCE($5, phone), source = COALESCE($6, source)
          WHERE id = $1 AND status <> 'WON' RETURNING id, status`,
        [req.params.id, input.status ?? null, input.notes ?? null,
         input.name ?? null, input.phone ?? null, input.source ?? null]);
      if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Enquiry not found or already converted");
      return r.rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** DELETE /:id — remove an enquiry logged by mistake (a won one is part of a project and stays). */
leadsRouter.delete("/:id", async (req, res, next) => {
  try {
    await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(`DELETE FROM leads WHERE id = $1 AND status <> 'WON' RETURNING id`, [req.params.id]);
      if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Enquiry not found or already converted");
    });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});

/** POST /:id/convert — a won lead becomes a Project (FR-PRJ-07). */
leadsRouter.post(
  "/:id/convert",
  requireRole("OWNER_ADMIN"), // converting a lead creates a project
  async (req, res, next) => {
    try {
      const input = LeadConvertSchema.parse(req.body);
      const { orgId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        const lead = await c.query("SELECT id, status, name FROM leads WHERE id = $1", [req.params.id]);
        if (!lead.rowCount) throw new AppError(404, "NOT_FOUND", "Lead not found");
        if (lead.rows[0].status === "WON") {
          throw new AppError(409, "CONFLICT", "Lead already converted");
        }
        const year = new Date().getFullYear();
        const code = formatRef("PRJ", year, await nextRef(c, orgId, "PRJ", year));
        const projectId = newId();
        await c.query(
          `INSERT INTO projects (id, org_id, code, name, client_name, city, built_area_sqft)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [projectId, orgId, code, input.projectName, lead.rows[0].name, input.city ?? null, input.builtAreaSqFt],
        );
        await c.query(
          `INSERT INTO sites (id, org_id, name, project_id) VALUES ($1,$2,'Main store',$3)`,
          [newId(), orgId, projectId],
        );
        await c.query(
          "UPDATE leads SET status = 'WON', project_id = $2 WHERE id = $1",
          [req.params.id, projectId],
        );
        return { projectId, code };
      });
      res.status(201).json(out);
    } catch (err) { next(err); }
  },
);
