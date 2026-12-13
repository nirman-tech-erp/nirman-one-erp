import { Router } from "express";
import {
  AppError, BoqItemSchema, IssueSchema, MrnSchema, PoCreateSchema,
  PoUpdateSchema, StockItemSchema, StockItemUpdateSchema, VendorSchema, VendorUpdateSchema, formatRef, seesPrices,
} from "@erp/shared";
import { newId, nextRef, withTenant } from "@erp/db";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { assertEntityAccess, assertProjectAccess, guardProjectParam, scopeFor } from "../lib/access.js";

export const purchaseRouter = Router();
purchaseRouter.use(requireAuth);
purchaseRouter.param("projectId", guardProjectParam);

const MANAGERS = requireRole("OWNER_ADMIN", "PROJECT_MANAGER");

const yr = () => new Date().getFullYear();

/* ---------- vendors & stock items & BOQ ---------- */

purchaseRouter.post("/vendors", MANAGERS, async (req, res, next) => {
  try {
    const input = VendorSchema.parse(req.body);
    const { orgId } = req.auth!;
    const v = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `INSERT INTO vendors (id, org_id, name, gstin, pan, party_type)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name`,
        [newId(), orgId, input.name, input.gstin ?? null, input.pan ?? null, input.partyType],
      );
      return r.rows[0];
    });
    res.status(201).json(v);
  } catch (err) { next(err); }
});

purchaseRouter.post("/stock-items", MANAGERS, async (req, res, next) => {
  try {
    const input = StockItemSchema.parse(req.body);
    const { orgId } = req.auth!;
    const s = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `INSERT INTO stock_items (id, org_id, name, hsn, unit, min_level)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, unit`,
        [newId(), orgId, input.name, input.hsn ?? null, input.unit, input.minLevel ?? null],
      );
      return r.rows[0];
    });
    res.status(201).json(s);
  } catch (err) { next(err); }
});

purchaseRouter.post("/projects/:projectId/boq-items", MANAGERS, async (req, res, next) => {
  try {
    const input = BoqItemSchema.parse(req.body);
    const { orgId } = req.auth!;
    const b = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `INSERT INTO boq_items (id, org_id, project_id, code, description, unit, est_qty, est_rate)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, code`,
        [newId(), orgId, req.params.projectId, input.code, input.description, input.unit, input.estQty, input.estRate],
      );
      return r.rows[0];
    });
    res.status(201).json(b);
  } catch (err) { next(err); }
});

/** Lists the entry forms pick from. */
purchaseRouter.get("/vendors", MANAGERS, async (req, res, next) => {
  try {
    const items = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(`SELECT id, name, gstin FROM vendors ORDER BY name`)).rows);
    res.json({ items });
  } catch (err) { next(err); }
});

purchaseRouter.get("/stock-items", async (req, res, next) => {
  try {
    const items = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(
        `SELECT id, name, unit, hsn, min_level AS "minLevel" FROM stock_items ORDER BY name`)).rows
        .map((x) => ({ ...x, minLevel: x.minLevel == null ? null : Number(x.minLevel) })));
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- purchase orders ---------- */

purchaseRouter.post("/purchase-orders", MANAGERS, async (req, res, next) => {
  try {
    const input = PoCreateSchema.parse(req.body);
    const idem = req.header("Idempotency-Key") ?? null; // FR-API-04
    const { orgId } = req.auth!;
    const po = await withTenant(orgId, async (c) => {
      await assertProjectAccess(c, req.auth!, input.projectId);
      if (idem) {
        const dup = await c.query(
          `SELECT id, ref_no AS "refNo", status FROM purchase_orders WHERE idempotency_key = $1`, [idem]);
        if (dup.rowCount) return { ...dup.rows[0], duplicate: true };
      }
      const refNo = formatRef("PO", yr(), await nextRef(c, orgId, "PO", yr()));
      const id = newId();
      await c.query(
        `INSERT INTO purchase_orders (id, org_id, ref_no, project_id, vendor_id, notes, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, orgId, refNo, input.projectId, input.vendorId, input.notes ?? null, idem],
      );
      for (const l of input.lines) {
        await c.query(
          `INSERT INTO purchase_order_lines
             (id, org_id, po_id, stock_item_id, boq_item_id, description, hsn, qty, unit, rate, gst_pct)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [newId(), orgId, id, l.stockItemId ?? null, l.boqItemId ?? null,
           l.description, l.hsn ?? null, l.qty, l.unit, l.rate, l.gstPct],
        );
      }
      return { id, refNo, status: "DRAFT", lines: input.lines.length };
    });
    res.status(po.duplicate ? 200 : 201).json(po);
  } catch (err) { next(err); }
});

/** Approval is attributed — writes an ApprovalAction row (FR-FND-05). */
purchaseRouter.post(
  "/purchase-orders/:id/approve",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const { orgId, userId, role } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        await assertEntityAccess(c, req.auth!, "PURCHASE_ORDER", req.params.id, "Purchase order not found");
        if (role !== "OWNER_ADMIN") {
          const lim = await c.query(
            `SELECT po_approval_limit AS v FROM org_settings WHERE org_id = $1`, [orgId]);
          const limit = lim.rowCount ? Number(lim.rows[0].v) : 500000;
          const tot = await c.query(
            `SELECT COALESCE(SUM(qty * rate),0) AS v FROM purchase_order_lines WHERE po_id = $1`,
            [req.params.id]);
          if (Number(tot.rows[0].v) > limit) {
            throw new AppError(403, "FORBIDDEN",
              `Purchase orders above ₹${limit.toLocaleString("en-IN")} need the Owner's approval`);
          }
        }
        const r = await c.query(
          `UPDATE purchase_orders SET status = 'APPROVED' WHERE id = $1 AND status = 'DRAFT' RETURNING id`,
          [req.params.id],
        );
        if (!r.rowCount) throw new AppError(409, "CONFLICT", "This purchase order is not waiting for approval");
        await c.query(
          `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id)
           VALUES ($1,$2,'PURCHASE_ORDER',$3,'APPROVED',$4)`,
          [newId(), orgId, req.params.id, userId],
        );
        return { id: req.params.id, status: "APPROVED" };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/** One PO with its lines — used to receive material against it. */
purchaseRouter.get("/purchase-orders/:id", async (req, res, next) => {
  try {
    const out = await withTenant(req.auth!.orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "PURCHASE_ORDER", req.params.id, "Purchase order not found");
      const po = await c.query(
        `SELECT po.id, po.ref_no AS "refNo", po.status, po.project_id AS "projectId",
                po.vendor_id AS "vendorId", po.notes, v.name AS vendor, p.name AS project
           FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id
           JOIN projects p ON p.id = po.project_id WHERE po.id = $1`, [req.params.id]);
      const lines = await c.query(
        `SELECT stock_item_id AS "stockItemId", description, qty, unit, rate, gst_pct AS "gstPct"
           FROM purchase_order_lines WHERE po_id = $1 ORDER BY description`, [req.params.id]);
      const prices = seesPrices(req.auth!.role);
      return {
        ...po.rows[0],
        lines: lines.rows.map(({ rate, gstPct, ...l }) => ({
          ...l, qty: Number(l.qty), ...(prices ? { rate: Number(rate), gstPct: Number(gstPct) } : {}),
        })),
      };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** Reject a draft PO — it is cancelled, never deleted, and the rejection is attributed. */
purchaseRouter.post("/purchase-orders/:id/reject", MANAGERS, async (req, res, next) => {
  try {
    const { orgId, userId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "PURCHASE_ORDER", req.params.id, "Purchase order not found");
      const r = await c.query(
        `UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = $1 AND status = 'DRAFT' RETURNING id`,
        [req.params.id],
      );
      if (!r.rowCount) throw new AppError(409, "CONFLICT", "This purchase order is not waiting for approval");
      await c.query(
        `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id, note)
         VALUES ($1,$2,'PURCHASE_ORDER',$3,'REJECTED',$4,$5)`,
        [newId(), orgId, req.params.id, userId, req.body?.note ?? null],
      );
      return { id: req.params.id, status: "CANCELLED" };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** BOQ committed-vs-estimated (FR-ORD-04). */
purchaseRouter.get("/projects/:projectId/boq-vs-committed", MANAGERS, async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT b.code, b.description, b.est_qty * b.est_rate AS "estimated",
                COALESCE(SUM(l.qty * l.rate), 0) AS "committed"
           FROM boq_items b
           LEFT JOIN purchase_order_lines l ON l.boq_item_id = b.id
          WHERE b.project_id = $1
          GROUP BY b.id ORDER BY b.code`,
        [req.params.projectId],
      );
      return r.rows.map((x) => ({
        ...x, estimated: Number(x.estimated), committed: Number(x.committed),
        variance: Number(x.committed) - Number(x.estimated),
      }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- stock: MRN in, Issue Slip out, ledger ---------- */

purchaseRouter.post("/stock/mrn", async (req, res, next) => {
  try {
    const input = MrnSchema.parse(req.body);
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const po = await c.query(
        `SELECT project_id AS "projectId", status FROM purchase_orders WHERE id = $1`, [input.poId]);
      if (!po.rowCount) throw new AppError(404, "NOT_FOUND", "PO not found");
      await assertProjectAccess(c, req.auth!, po.rows[0].projectId);
      const site = await c.query(`SELECT project_id AS "projectId" FROM sites WHERE id = $1`, [input.siteId]);
      if (site.rows[0]?.projectId !== po.rows[0].projectId)
        throw new AppError(400, "VALIDATION", "That store is not on this purchase order's project");
      if (["DRAFT", "CANCELLED"].includes(po.rows[0].status))
        throw new AppError(409, "CONFLICT", "PO must be approved before receiving");
      const poRates = await c.query(
        `SELECT stock_item_id AS "stockItemId", rate FROM purchase_order_lines WHERE po_id = $1`, [input.poId]);
      const rateOf = (id: string) => poRates.rows.find((r) => r.stockItemId === id)?.rate;
      for (const l of input.lines) {
        if (l.rate == null && rateOf(l.stockItemId) == null)
          throw new AppError(400, "VALIDATION", "That material is not on this purchase order");
      }
      const refNo = formatRef("MRN", yr(), await nextRef(c, orgId, "MRN", yr()));
      for (const [i, l] of input.lines.entries()) {
        await c.query(
          `INSERT INTO stock_movements (id, org_id, ref_no, type, stock_item_id, site_id, project_id, po_id, qty, rate)
           VALUES ($1,$2,$3,'MRN',$4,$5,$6,$7,$8,$9)`,
          [newId(), orgId, i === 0 ? refNo : `${refNo}/${i + 1}`,
           l.stockItemId, input.siteId, po.rows[0].projectId, input.poId, l.qty, l.rate ?? rateOf(l.stockItemId)],
        );
      }
      await c.query(`UPDATE purchase_orders SET status = 'RECEIVED' WHERE id = $1`, [input.poId]);
      return { refNo, lines: input.lines.length };
    });
    res.status(201).json(out);
  } catch (err) { next(err); }
});

purchaseRouter.post("/stock/issue", async (req, res, next) => {
  try {
    const input = IssueSchema.parse(req.body);
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertProjectAccess(c, req.auth!, input.projectId);
      const site = await c.query(`SELECT project_id AS "projectId" FROM sites WHERE id = $1`, [input.siteId]);
      if (site.rows[0]?.projectId !== input.projectId)
        throw new AppError(400, "VALIDATION", "That store is not on this project");
      const bal = await c.query(
        `SELECT COALESCE(SUM(CASE WHEN type IN ('MRN','ADJUSTMENT') THEN qty ELSE -qty END),0) AS "onHand"
           FROM stock_movements WHERE stock_item_id = $1 AND site_id = $2`,
        [input.stockItemId, input.siteId],
      );
      if (Number(bal.rows[0].onHand) < input.qty)
        throw new AppError(409, "CONFLICT", `Insufficient stock: on hand ${bal.rows[0].onHand}`);
      const refNo = formatRef("ISS", yr(), await nextRef(c, orgId, "ISS", yr()));
      await c.query(
        `INSERT INTO stock_movements (id, org_id, ref_no, type, stock_item_id, site_id, project_id, qty)
         VALUES ($1,$2,$3,'ISSUE',$4,$5,$6,$7)`,
        [newId(), orgId, refNo, input.stockItemId, input.siteId, input.projectId, input.qty],
      );
      return { refNo };
    });
    res.status(201).json(out);
  } catch (err) { next(err); }
});

/** Per-site stock ledger with low-stock flags (FR-INV-01/03). */
purchaseRouter.get("/stock/ledger", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT si.id AS "stockItemId", si.name, si.unit, si.min_level AS "minLevel",
                m.site_id AS "siteId", s.name AS "siteName",
                SUM(CASE WHEN m.type IN ('MRN','ADJUSTMENT') THEN m.qty ELSE -m.qty END) AS "onHand"
           FROM stock_movements m
           JOIN stock_items si ON si.id = m.stock_item_id
           JOIN sites s ON s.id = m.site_id
          WHERE ($1::text IS NULL OR m.project_id = $1)
            AND ($2::text[] IS NULL OR m.project_id = ANY($2))
          GROUP BY si.id, m.site_id, s.name ORDER BY si.name`,
        [req.query.projectId ?? null, scope],
      );
      return r.rows.map((x) => ({
        ...x, onHand: Number(x.onHand),
        low: x.minLevel != null && Number(x.onHand) < Number(x.minLevel),
      }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/** GET /purchase-orders — recent POs with totals (UI list). */
purchaseRouter.get("/purchase-orders", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT po.id, po.ref_no AS "refNo", po.status, po.order_date AS "orderDate",
                v.name AS vendor, p.name AS project, po.project_id AS "projectId",
                COALESCE(SUM(l.qty * l.rate),0) AS total,
                string_agg(l.description || ' — ' || rtrim(rtrim(l.qty::text, '0'), '.') || ' ' || l.unit, ', '
                           ORDER BY l.description) AS items
           FROM purchase_orders po
           JOIN vendors v ON v.id = po.vendor_id
           JOIN projects p ON p.id = po.project_id
           LEFT JOIN purchase_order_lines l ON l.po_id = po.id
          WHERE ($1::text IS NULL OR po.project_id = $1)
            AND ($2::text[] IS NULL OR po.project_id = ANY($2))
          GROUP BY po.id, v.name, p.name
          ORDER BY po.order_date DESC LIMIT 50`,
        [req.query.projectId ?? null, scope],
      );
      const prices = seesPrices(req.auth!.role);
      // site engineers see what is coming and how much — never what it costs
      return r.rows.map(({ total, ...x }) => (prices ? { ...x, total: Number(total) } : x));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- corrections ---------- */

purchaseRouter.patch("/vendors/:id", MANAGERS, async (req, res, next) => {
  try {
    const input = VendorUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `UPDATE vendors SET name = COALESCE($2, name),
                gstin = CASE WHEN $3::boolean THEN $4 ELSE gstin END,
                pan = CASE WHEN $5::boolean THEN $6 ELSE pan END
          WHERE id = $1 RETURNING id, name, gstin`,
        [req.params.id, input.name ?? null, input.gstin !== undefined, input.gstin || null,
         input.pan !== undefined, input.pan || null]);
      if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Vendor not found");
      return r.rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

purchaseRouter.patch("/stock-items/:id", MANAGERS, async (req, res, next) => {
  try {
    const input = StockItemUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `UPDATE stock_items SET name = COALESCE($2, name),
                hsn = CASE WHEN $3::boolean THEN $4 ELSE hsn END,
                min_level = CASE WHEN $5::boolean THEN $6::numeric ELSE min_level END
          WHERE id = $1 RETURNING id, name, unit`,
        [req.params.id, input.name ?? null, input.hsn !== undefined, input.hsn || null,
         input.minLevel !== undefined, input.minLevel ?? null]);
      if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Material not found");
      return r.rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** A draft order can be corrected or thrown away; once approved it is a commitment and stays. */
async function draftOnly(c: import("pg").PoolClient, id: string) {
  const r = await c.query(`SELECT status FROM purchase_orders WHERE id = $1`, [id]);
  if (r.rows[0]?.status !== "DRAFT")
    throw new AppError(409, "CONFLICT", "Only a draft order can be changed — this one is already approved, received or cancelled");
}

purchaseRouter.patch("/purchase-orders/:id", MANAGERS, async (req, res, next) => {
  try {
    const input = PoUpdateSchema.parse(req.body);
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "PURCHASE_ORDER", req.params.id, "Purchase order not found");
      await draftOnly(c, req.params.id);
      await c.query(
        `UPDATE purchase_orders SET vendor_id = COALESCE($2, vendor_id),
                notes = CASE WHEN $3::boolean THEN $4 ELSE notes END WHERE id = $1`,
        [req.params.id, input.vendorId ?? null, input.notes !== undefined, input.notes ?? null]);
      if (input.lines) {
        if (input.lines.length === 0) throw new AppError(400, "VALIDATION", "An order needs at least one material");
        await c.query(`DELETE FROM purchase_order_lines WHERE po_id = $1`, [req.params.id]);
        for (const l of input.lines) {
          await c.query(
            `INSERT INTO purchase_order_lines
               (id, org_id, po_id, stock_item_id, boq_item_id, description, hsn, qty, unit, rate, gst_pct)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [newId(), orgId, req.params.id, l.stockItemId ?? null, l.boqItemId ?? null,
             l.description, l.hsn ?? null, l.qty, l.unit, l.rate, l.gstPct]);
        }
      }
      return { id: req.params.id };
    });
    res.json(out);
  } catch (err) { next(err); }
});

purchaseRouter.delete("/purchase-orders/:id", MANAGERS, async (req, res, next) => {
  try {
    await withTenant(req.auth!.orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "PURCHASE_ORDER", req.params.id, "Purchase order not found");
      await draftOnly(c, req.params.id);
      await c.query(`DELETE FROM purchase_order_lines WHERE po_id = $1`, [req.params.id]);
      await c.query(`DELETE FROM purchase_orders WHERE id = $1`, [req.params.id]);
    });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});
