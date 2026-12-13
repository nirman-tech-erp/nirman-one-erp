import { Router } from "express";
import { withTenant } from "@erp/db";
import type pg from "pg";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { scopeFor } from "../lib/access.js";

export const reportsRouter = Router();
// money roll-ups: Owner (every site) and Project Managers (their own sites)
reportsRouter.use(requireAuth, requireRole("OWNER_ADMIN", "PROJECT_MANAGER"));

/** Scope comes from the shared rule in team.ts: org-wide roles see all. */
/**
 * GET /reports/portfolio — one row per project with the four columns
 * from the reference sketch, plus ₹/sqft as the headline metric.
 */
reportsRouter.get("/portfolio", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const rows = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const params: unknown[] = [];
      let where = "";
      if (scope) {
        params.push(scope);
        where = "WHERE p.id = ANY($1)";
      }
      const projects = await c.query(
        `SELECT p.id, p.code, p.name, p.built_area_sqft AS "areaSqFt" FROM projects p ${where} ORDER BY p.code`,
        params,
      );
      const purch = await c.query(
        `SELECT po.project_id AS id, COALESCE(SUM(l.qty * l.rate),0) AS v
           FROM purchase_orders po JOIN purchase_order_lines l ON l.po_id = po.id
          WHERE po.status <> 'CANCELLED' GROUP BY po.project_id`,
      );
      const billed = await c.query(
        `SELECT project_id AS id, COALESCE(SUM(total),0) AS b FROM invoices
          WHERE status <> 'CANCELLED' GROUP BY project_id`,
      );
      const collected = await c.query(
        `SELECT i.project_id AS id, COALESCE(SUM(pay.amount),0) AS col
           FROM payments pay JOIN invoices i ON i.id = pay.invoice_id
          WHERE pay.direction = 'RECEIPT' GROUP BY i.project_id`,
      );
      const stock = await c.query(
        `SELECT m.project_id AS id,
                COALESCE(SUM(CASE WHEN m.type IN ('MRN','ADJUSTMENT')
                  THEN m.qty * COALESCE(m.rate, a.ar, 0)
                  ELSE -m.qty * COALESCE(a.ar, 0) END),0) AS sv
           FROM stock_movements m
           LEFT JOIN (SELECT stock_item_id, AVG(rate) AS ar FROM stock_movements
                       WHERE type = 'MRN' AND rate IS NOT NULL GROUP BY stock_item_id) a
             ON a.stock_item_id = m.stock_item_id
          GROUP BY m.project_id`,
      );
      const exp = await c.query(
        `SELECT project_id AS id,
                COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'),0) AS approved,
                COUNT(*) FILTER (WHERE status = 'PENDING') AS pending
           FROM expenses GROUP BY project_id`,
      );
      const idx = (rs: pg.QueryResult) =>
        Object.fromEntries(rs.rows.map((r) => [r.id, r]));
      const P = idx(purch), B = idx(billed), C = idx(collected), S = idx(stock), E = idx(exp);
      return projects.rows.map((p) => {
        const purchases = Number(P[p.id]?.v ?? 0);
        const area = Number(p.areaSqFt);
        return {
          projectId: p.id, code: p.code, name: p.name,
          account: { billed: Number(B[p.id]?.b ?? 0), collected: Number(C[p.id]?.col ?? 0) },
          inventory: { stockValue: Math.round(Number(S[p.id]?.sv ?? 0) * 100) / 100 },
          order: {
            purchaseTotal: purchases,
            costPerSqFt: area > 0 ? Math.round((purchases / area) * 100) / 100 : null,
          },
          expense: {
            approvedTotal: Number(E[p.id]?.approved ?? 0),
            pendingCount: Number(E[p.id]?.pending ?? 0),
          },
        };
      });
    });
    res.json({ items: rows });
  } catch (err) { next(err); }
});
