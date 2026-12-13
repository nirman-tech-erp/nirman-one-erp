import { Router } from "express";
import {
  AppError,
  CreateProjectSchema,
  ProjectUpdateSchema,
  CursorQuerySchema,
  formatRef,
  seesPrices,
} from "@erp/shared";
import { newId, nextRef, withTenant } from "@erp/db";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { scopeFor } from "../lib/access.js";

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

/** GET / — cursor-paginated (FR-API-03). */
projectsRouter.get("/", async (req, res, next) => {
  try {
    const { cursor, limit } = CursorQuerySchema.parse(req.query);
    const { orgId } = req.auth!;
    const rows = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT id, code, name, client_name AS "clientName", city,
                built_area_sqft AS "builtAreaSqFt",
                contract_value AS "contractValue", status
           FROM projects
          WHERE ($1::text IS NULL OR id > $1)
            AND ($3::text[] IS NULL OR id = ANY($3))
          ORDER BY id
          LIMIT $2`,
        [cursor ?? null, limit + 1, scope],
      );
      // site engineers never see contract values
      return seesPrices(req.auth!.role) ? r.rows : r.rows.map(({ contractValue: _cv, ...p }) => p);
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    res.json({ items, nextCursor: hasMore ? items[items.length - 1].id : null });
  } catch (err) {
    next(err);
  }
});

/** POST / — Owner only. Auto code PRJ-YYYY-NNNN when omitted. */
projectsRouter.post(
  "/",
  requireRole("OWNER_ADMIN"),
  async (req, res, next) => {
    try {
      const input = CreateProjectSchema.parse(req.body);
      const { orgId } = req.auth!;
      const project = await withTenant(orgId, async (c) => {
        const code =
          input.code ??
          formatRef("PRJ", new Date().getFullYear(), await nextRef(c, orgId, "PRJ", new Date().getFullYear()));
        const dup = await c.query(
          "SELECT 1 FROM projects WHERE org_id = $1 AND code = $2",
          [orgId, code],
        );
        if (dup.rowCount) throw new AppError(409, "CONFLICT", "Project code already exists");
        const r = await c.query(
          `INSERT INTO projects
             (id, org_id, code, name, client_name, city, built_area_sqft, contract_value)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, code, name, built_area_sqft AS "builtAreaSqFt"`,
          [
            newId(),
            orgId,
            code,
            input.name,
            input.clientName ?? null,
            input.city ?? null,
            input.builtAreaSqFt,
            input.contractValue ?? null,
          ],
        );
        await c.query(
          `INSERT INTO sites (id, org_id, name, project_id) VALUES ($1,$2,'Main store',$3)`,
          [newId(), orgId, r.rows[0].id]);
        return r.rows[0];
      });
      res.status(201).json(project);
    } catch (err) {
      next(err);
    }
  },
);

/** GET /:id */
projectsRouter.get("/:id", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const row = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      if (scope && !scope.includes(req.params.id)) return undefined;
      const r = await c.query(
        `SELECT id, code, name, client_name AS "clientName", city,
                built_area_sqft AS "builtAreaSqFt",
                contract_value AS "contractValue", status
           FROM projects WHERE id = $1`,
        [req.params.id],
      );
      return r.rows[0];
    });
    if (!row) throw new AppError(404, "NOT_FOUND", "Project not found");
    if (!seesPrices(req.auth!.role)) delete row.contractValue;
    res.json(row);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /:id/rollup — the sketch's dashboard row. Purchases / stock /
 * accounts / expense sums join in as Phases 4–5 land their tables;
 * shape is stable from day one so the UI can bind now.
 */
projectsRouter.get("/:id/rollup", requireRole("OWNER_ADMIN", "PROJECT_MANAGER"), async (req, res, next) => {
  try {
    const { orgId, userId, role } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, { userId, role });
      if (scope && !scope.includes(req.params.id)) {
        throw new AppError(404, "NOT_FOUND", "Project not found");
      }
      const p = await c.query(
        `SELECT id, name, built_area_sqft AS "areaSqFt" FROM projects WHERE id = $1`,
        [req.params.id],
      );
      if (!p.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");
      const [purch, billed, collected, stock, exp] = await Promise.all([
        c.query(
          `SELECT COALESCE(SUM(l.qty * l.rate),0) AS v
             FROM purchase_orders po JOIN purchase_order_lines l ON l.po_id = po.id
            WHERE po.project_id = $1 AND po.status <> 'CANCELLED'`,
          [req.params.id],
        ),
        c.query(
          `SELECT COALESCE(SUM(total),0) AS v FROM invoices WHERE project_id = $1 AND status <> 'CANCELLED'`,
          [req.params.id],
        ),
        c.query(
          `SELECT COALESCE(SUM(pay.amount),0) AS v FROM payments pay
             JOIN invoices i ON i.id = pay.invoice_id
            WHERE i.project_id = $1 AND pay.direction = 'RECEIPT'`,
          [req.params.id],
        ),
        c.query(
          `SELECT COALESCE(SUM(CASE WHEN m.type IN ('MRN','ADJUSTMENT')
                    THEN m.qty * COALESCE(m.rate, a.ar, 0)
                    ELSE -m.qty * COALESCE(a.ar, 0) END),0) AS v
             FROM stock_movements m
             LEFT JOIN (SELECT stock_item_id, AVG(rate) AS ar FROM stock_movements
                         WHERE type = 'MRN' AND rate IS NOT NULL GROUP BY stock_item_id) a
               ON a.stock_item_id = m.stock_item_id
            WHERE m.project_id = $1`,
          [req.params.id],
        ),
        c.query(
          `SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'),0) AS approved,
                  COUNT(*) FILTER (WHERE status = 'PENDING') AS pending
             FROM expenses WHERE project_id = $1`,
          [req.params.id],
        ),
      ]);
      const purchases = Number(purch.rows[0].v);
      const area = Number(p.rows[0].areaSqFt);
      return {
        projectId: p.rows[0].id,
        name: p.rows[0].name,
        builtAreaSqFt: area,
        account: { billed: Number(billed.rows[0].v), collected: Number(collected.rows[0].v) },
        inventory: { stockValue: Math.round(Number(stock.rows[0].v) * 100) / 100 },
        order: {
          purchaseTotal: purchases,
          costPerSqFt: area > 0 ? Math.round((purchases / area) * 100) / 100 : null,
        },
        expense: {
          approvedTotal: Number(exp.rows[0].approved),
          pendingCount: Number(exp.rows[0].pending),
        },
      };
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

/** PATCH /:id — Owner corrects a project's details. */
projectsRouter.patch("/:id", requireRole("OWNER_ADMIN"), async (req, res, next) => {
  try {
    const input = ProjectUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `UPDATE projects SET name = COALESCE($2, name), client_name = COALESCE($3, client_name),
                city = COALESCE($4, city), built_area_sqft = COALESCE($5, built_area_sqft),
                contract_value = CASE WHEN $6::boolean THEN $7::numeric ELSE contract_value END
          WHERE id = $1 RETURNING id, name`,
        [req.params.id, input.name ?? null, input.clientName ?? null, input.city ?? null,
         input.builtAreaSqFt ?? null, input.contractValue !== undefined, input.contractValue ?? null]);
      if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");
      return r.rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});
