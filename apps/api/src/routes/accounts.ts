import { Router } from "express";
import {
  AppError, ExpenseCreateSchema, ExpenseUpdateSchema, InvoiceCreateSchema, PaymentSchema, seesPrices,
  formatRef, gstSplit, r2, raBillCompute, tdsCompute,
} from "@erp/shared";
import { newId, nextRef, withTenant } from "@erp/db";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { assertEntityAccess, assertProjectAccess, scopeFor } from "../lib/access.js";
import {
  expenseJournal, invoiceJournal, paymentJournal, postJournal,
} from "../lib/ledger.js";

export const accountsRouter = Router();
accountsRouter.use(requireAuth);

const OWNER = requireRole("OWNER_ADMIN");
const MANAGERS = requireRole("OWNER_ADMIN", "PROJECT_MANAGER");

const yr = () => new Date().getFullYear();

async function orgSettings(c: import("pg").PoolClient, orgId: string) {
  const r = await c.query(
    `SELECT state_code AS "stateCode", expense_approval_limit AS "limit" FROM org_settings WHERE org_id = $1`,
    [orgId],
  );
  if (r.rowCount) return { stateCode: r.rows[0].stateCode as string, limit: Number(r.rows[0].limit) };
  await c.query("INSERT INTO org_settings (org_id) VALUES ($1) ON CONFLICT DO NOTHING", [orgId]);
  return { stateCode: "27", limit: 50000 };
}

/* ---------- invoices: GST tax invoice + RA bill (FR-ACC-02/03) ---------- */

accountsRouter.post(
  "/invoices",
  MANAGERS,
  async (req, res, next) => {
    try {
      const input = InvoiceCreateSchema.parse(req.body);
      const idem = req.header("Idempotency-Key") ?? null;
      const { orgId } = req.auth!;
      const inv = await withTenant(orgId, async (c) => {
        await assertProjectAccess(c, req.auth!, input.projectId);
        if (idem) {
          const dup = await c.query(
            `SELECT id, ref_no AS "refNo", total FROM invoices WHERE idempotency_key = $1`, [idem]);
          if (dup.rowCount) return { ...dup.rows[0], duplicate: true };
        }
        const { stateCode } = await orgSettings(c, orgId);
        const isRa = input.type === "RA_BILL";
        const calc = isRa
          ? raBillCompute(input.workValue, input.retentionPct, stateCode, input.placeOfSupply, input.gstPct)
          : { retentionAmt: 0, taxable: r2(input.workValue),
              ...gstSplit(stateCode, input.placeOfSupply, r2(input.workValue), input.gstPct),
              total: 0 };
        if (!isRa) calc.total = r2(calc.taxable + calc.tax);
        const prefix = isRa ? "RA" : "INV";
        const refNo = formatRef(prefix, yr(), await nextRef(c, orgId, prefix, yr()));
        const id = newId();
        await c.query(
          `INSERT INTO invoices (id, org_id, ref_no, type, project_id, place_of_supply,
             work_value, retention_pct, retention_amt, taxable_value, cgst, sgst, igst, total, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [id, orgId, refNo, input.type, input.projectId, input.placeOfSupply,
           input.workValue, isRa ? input.retentionPct : null, calc.retentionAmt,
           calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.total, idem],
        );
        await postJournal(c, orgId, `${refNo} issued`, "INVOICE", id,
          invoiceJournal(calc.taxable, calc.tax, calc.retentionAmt));
        return { id, refNo, ...calc };
      });
      res.status(inv.duplicate ? 200 : 201).json(inv);
    } catch (err) { next(err); }
  },
);

/* ---------- payments with TDS (FR-ACC-04) ---------- */

accountsRouter.post(
  "/payments",
  OWNER,
  async (req, res, next) => {
    try {
      const input = PaymentSchema.parse(req.body);
      const idem = req.header("Idempotency-Key") ?? null;
      const { orgId } = req.auth!;
      const pay = await withTenant(orgId, async (c) => {
        if (idem) {
          const dup = await c.query(
            `SELECT id, ref_no AS "refNo" FROM payments WHERE idempotency_key = $1`, [idem]);
          if (dup.rowCount) return { ...dup.rows[0], duplicate: true };
        }
        if (input.direction === "RECEIPT" && !input.invoiceId)
          throw new AppError(400, "VALIDATION", "invoiceId required for receipts");
        if (input.direction === "DISBURSEMENT" && !input.vendorId)
          throw new AppError(400, "VALIDATION", "vendorId required for disbursements");
        let invoice: { total: number; paid: number } | null = null;
        if (input.direction === "RECEIPT") {
          const inv = await c.query(
            `SELECT i.total, i.status,
                    COALESCE((SELECT SUM(amount) FROM payments p WHERE p.invoice_id = i.id AND p.direction = 'RECEIPT'), 0) AS paid
               FROM invoices i WHERE i.id = $1`, [input.invoiceId]);
          if (!inv.rowCount) throw new AppError(404, "NOT_FOUND", "Bill not found");
          if (inv.rows[0].status === "CANCELLED") throw new AppError(409, "CONFLICT", "This bill was cancelled");
          invoice = { total: Number(inv.rows[0].total), paid: Number(inv.rows[0].paid) };
          const due = r2(invoice.total - invoice.paid);
          if (due <= 0) throw new AppError(409, "CONFLICT", "This bill is already fully paid");
          if (input.amount > due + 0.5)
            throw new AppError(400, "VALIDATION", `Only ₹${due.toLocaleString("en-IN")} is still due on this bill`);
        }
        const tds = input.direction === "DISBURSEMENT" ? tdsCompute(input.amount, input.tdsPct) : 0;
        const refNo = formatRef("PAY", yr(), await nextRef(c, orgId, "PAY", yr()));
        const id = newId();
        await c.query(
          `INSERT INTO payments (id, org_id, ref_no, direction, invoice_id, vendor_id, amount, tds_section, tds_amount, method, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, orgId, refNo, input.direction, input.invoiceId ?? null, input.vendorId ?? null,
           input.amount, input.tdsSection ?? null, tds, input.method ?? null, idem],
        );
        if (invoice) {
          // paid in full once receipts reach the bill total (within 50 paise of rounding)
          const paidNow = r2(invoice.paid + input.amount);
          await c.query(`UPDATE invoices SET status = $2 WHERE id = $1`,
            [input.invoiceId, paidNow >= invoice.total - 0.5 ? "PAID" : "PARTLY_PAID"]);
        }
        await postJournal(c, orgId, `${refNo} ${input.direction.toLowerCase()}`, "PAYMENT", id,
          paymentJournal(input.direction, r2(input.amount), tds));
        return { id, refNo, tdsAmount: tds, netPaid: r2(input.amount - tds) };
      });
      res.status(pay.duplicate ? 200 : 201).json(pay);
    } catch (err) { next(err); }
  },
);

/* ---------- expenses: threshold-gated, attributed approvals (FR-EXP, FR-FND-05/06) ---------- */

accountsRouter.post("/expenses", async (req, res, next) => {
  try {
    const input = ExpenseCreateSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const exp = await withTenant(orgId, async (c) => {
      await assertProjectAccess(c, req.auth!, input.projectId);
      let costCodeId: string | null = null;
      if (input.costCode) {
        const cc = await c.query(
          `INSERT INTO cost_codes (id, org_id, code, name) VALUES ($1,$2,$3,$3)
           ON CONFLICT (org_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id`,
          [newId(), orgId, input.costCode],
        );
        costCodeId = cc.rows[0].id;
      }
      const refNo = formatRef("EXP", yr(), await nextRef(c, orgId, "EXP", yr()));
      const r = await c.query(
        `INSERT INTO expenses (id, org_id, ref_no, project_id, submitted_by_id, cost_code_id, description, amount, client_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (client_ref) DO NOTHING
         RETURNING id, ref_no AS "refNo", status`,
        [newId(), orgId, refNo, input.projectId, userId, costCodeId, input.description, input.amount, input.clientRef ?? null],
      );
      return r.rows[0] ?? { duplicate: true };
    });
    res.status(exp.duplicate ? 200 : 201).json(exp);
  } catch (err) { next(err); }
});

accountsRouter.post("/expenses/:id/approve", MANAGERS, async (req, res, next) => {
  try {
    const { orgId, userId, role } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "EXPENSE", req.params.id, "Expense not found");
      const e = await c.query(
        `SELECT id, amount, status FROM expenses WHERE id = $1`, [req.params.id]);
      if (!e.rowCount) throw new AppError(404, "NOT_FOUND", "Expense not found");
      if (e.rows[0].status !== "PENDING")
        throw new AppError(409, "CONFLICT", "This expense is not waiting for approval");
      const { limit } = await orgSettings(c, orgId);
      const amount = Number(e.rows[0].amount);
      const allowed =
        role === "OWNER_ADMIN" ||
        (amount <= limit && role === "PROJECT_MANAGER");
      if (!allowed) {
        throw new AppError(403, "FORBIDDEN",
          amount > limit
            ? `Expenses above ₹${Number(limit).toLocaleString("en-IN")} need the Owner's approval`
            : "You don't have permission to approve expenses");
      }
      await c.query(`UPDATE expenses SET status = 'APPROVED' WHERE id = $1`, [req.params.id]);
      await c.query(
        `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id)
         VALUES ($1,$2,'EXPENSE',$3,'APPROVED',$4)`,
        [newId(), orgId, req.params.id, userId],
      );
      await postJournal(c, orgId, `Expense approved`, "EXPENSE", req.params.id, expenseJournal(amount));
      return { id: req.params.id, status: "APPROVED" };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** Reject a pending expense — same people who may approve it may reject it. */
accountsRouter.post("/expenses/:id/reject", MANAGERS, async (req, res, next) => {
  try {
    const { orgId, userId, role } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "EXPENSE", req.params.id, "Expense not found");
      const e = await c.query(`SELECT amount, status FROM expenses WHERE id = $1`, [req.params.id]);
      if (e.rows[0].status !== "PENDING")
        throw new AppError(409, "CONFLICT", "This expense is not waiting for approval");
      const { limit } = await orgSettings(c, orgId);
      if (role !== "OWNER_ADMIN" && Number(e.rows[0].amount) > limit) {
        throw new AppError(403, "FORBIDDEN",
          `Expenses above ₹${Number(limit).toLocaleString("en-IN")} need the Owner's decision`);
      }
      await c.query(`UPDATE expenses SET status = 'REJECTED' WHERE id = $1`, [req.params.id]);
      await c.query(
        `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id, note)
         VALUES ($1,$2,'EXPENSE',$3,'REJECTED',$4,$5)`,
        [newId(), orgId, req.params.id, userId, req.body?.note ?? null],
      );
      return { id: req.params.id, status: "REJECTED" };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** Reversal appends — never deletes (FR-FND-05). */
accountsRouter.post(
  "/expenses/:id/reverse",
  OWNER,
  async (req, res, next) => {
    try {
      const { orgId, userId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        const e = await c.query(
          `UPDATE expenses SET status = 'REVERSED' WHERE id = $1 AND status = 'APPROVED'
           RETURNING amount`, [req.params.id]);
        if (!e.rowCount) throw new AppError(409, "CONFLICT", "Only APPROVED expenses can be reversed");
        await c.query(
          `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id, note)
           VALUES ($1,$2,'EXPENSE',$3,'REVERSED',$4,$5)`,
          [newId(), orgId, req.params.id, userId, req.body?.note ?? null],
        );
        const amt = Number(e.rows[0].amount);
        await postJournal(c, orgId, "Expense reversed", "EXPENSE", req.params.id, [
          { account: "2100", debit: amt },
          { account: "5000", credit: amt },
        ]);
        return { id: req.params.id, status: "REVERSED" };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/* ---------- approval trail + trial balance ---------- */

accountsRouter.get("/approvals", OWNER, async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT a.entity_type AS "entityType", a.entity_id AS "entityId", a.action,
                a.note, a.created_at AS "at", u.name AS "actor"
           FROM approval_actions a JOIN users u ON u.id = a.actor_id
          WHERE ($1::text IS NULL OR a.entity_type = $1)
            AND ($2::text IS NULL OR a.entity_id = $2)
          ORDER BY a.created_at DESC LIMIT 100`,
        [req.query.entityType ?? null, req.query.entityId ?? null],
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) { next(err); }
});

accountsRouter.get("/accounts/trial-balance", OWNER, async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const rows = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT a.code, a.name, a.type,
                SUM(l.debit)::numeric(14,2) AS debit, SUM(l.credit)::numeric(14,2) AS credit
           FROM ledger_entries l JOIN chart_of_accounts a ON a.id = l.account_id
          GROUP BY a.code, a.name, a.type ORDER BY a.code`,
      );
      return r.rows.map((x) => ({ ...x, debit: Number(x.debit), credit: Number(x.credit) }));
    });
    const totals = rows.reduce(
      (s, x) => ({ debit: r2(s.debit + x.debit), credit: r2(s.credit + x.credit) }),
      { debit: 0, credit: 0 },
    );
    res.json({ rows, totals, balanced: totals.debit === totals.credit });
  } catch (err) { next(err); }
});

/** GET /payments — money in and out (Owner). */
accountsRouter.get("/payments", OWNER, async (req, res, next) => {
  try {
    const items = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(
        `SELECT pa.id, pa.ref_no AS "refNo", pa.direction, pa.amount, pa.tds_amount AS "tdsAmount",
                pa.method, pa.paid_at AS "paidAt", i.ref_no AS "invoiceRef", v.name AS vendor
           FROM payments pa
           LEFT JOIN invoices i ON i.id = pa.invoice_id
           LEFT JOIN vendors v ON v.id = pa.vendor_id
          ORDER BY pa.paid_at DESC LIMIT 50`)).rows
        .map((x) => ({ ...x, amount: Number(x.amount), tdsAmount: Number(x.tdsAmount) })));
    res.json({ items });
  } catch (err) { next(err); }
});

/** GET /invoices — recent invoices (UI list). */
accountsRouter.get("/invoices", MANAGERS, async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT i.id, i.ref_no AS "refNo", i.type, i.status, i.total,
                i.retention_amt AS "retentionAmt", p.name AS project, i.project_id AS "projectId",
                COALESCE((SELECT SUM(pa.amount) FROM payments pa
                           WHERE pa.invoice_id = i.id AND pa.direction = 'RECEIPT'), 0) AS paid
           FROM invoices i JOIN projects p ON p.id = i.project_id
          WHERE ($1::text IS NULL OR i.project_id = $1)
            AND ($2::text[] IS NULL OR i.project_id = ANY($2))
          ORDER BY i.invoice_date DESC LIMIT 50`,
        [req.query.projectId ?? null, scope],
      );
      return r.rows.map((x) => {
        const total = Number(x.total), paid = Number(x.paid);
        return {
          ...x, total, paid,
          // a bill marked paid before part payments existed has no receipts but owes nothing
          balance: x.status === "PAID" || x.status === "CANCELLED" ? 0 : r2(total - paid),
          retentionAmt: x.retentionAmt == null ? null : Number(x.retentionAmt),
        };
      });
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/** GET /expenses — recent expenses with approver trail summary (UI list). */
accountsRouter.get("/expenses", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT e.id, e.ref_no AS "refNo", e.description, e.amount, e.status,
                e.expense_date AS "expenseDate", p.name AS project, e.project_id AS "projectId",
                (SELECT u.name FROM approval_actions a JOIN users u ON u.id = a.actor_id
                  WHERE a.entity_type = 'EXPENSE' AND a.entity_id = e.id
                  ORDER BY a.created_at DESC LIMIT 1) AS "lastActor",
                su.name AS "submittedBy", e.submitted_by_id AS "submittedById",
                e.receipt_doc_id AS "receiptDocId", cc.code AS "costCode"
           FROM expenses e
           LEFT JOIN cost_codes cc ON cc.id = e.cost_code_id JOIN projects p ON p.id = e.project_id
           LEFT JOIN users su ON su.id = e.submitted_by_id
          WHERE ($1::text IS NULL OR e.project_id = $1)
            AND ($2::text[] IS NULL OR e.project_id = ANY($2))
            AND ($3::text IS NULL OR e.submitted_by_id = $3)
          ORDER BY e.created_at DESC LIMIT 50`,
        // site engineers see only the expenses they submitted themselves
        [req.query.projectId ?? null, scope,
         req.auth!.role === "SITE_ENGINEER" ? req.auth!.userId : null],
      );
      return r.rows.map((x) => ({ ...x, amount: Number(x.amount) }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- corrections ---------- */

/** A pending expense can be fixed or withdrawn by whoever submitted it, or by a manager. */
async function pendingExpense(c: import("pg").PoolClient, auth: Parameters<typeof assertEntityAccess>[1], id: string) {
  await assertEntityAccess(c, auth, "EXPENSE", id, "Expense not found");
  const r = await c.query(`SELECT status, submitted_by_id AS "by" FROM expenses WHERE id = $1`, [id]);
  if (r.rows[0].status !== "PENDING")
    throw new AppError(409, "CONFLICT", "Only a pending expense can be changed — this one is already decided");
  if (r.rows[0].by !== auth.userId && !seesPrices(auth.role))
    throw new AppError(403, "FORBIDDEN", "You can change only the expenses you submitted");
}

accountsRouter.patch("/expenses/:id", async (req, res, next) => {
  try {
    const input = ExpenseUpdateSchema.parse(req.body);
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await pendingExpense(c, req.auth!, req.params.id);
      let costCodeId: string | null = null;
      if (input.costCode) {
        costCodeId = (await c.query(
          `INSERT INTO cost_codes (id, org_id, code, name) VALUES ($1,$2,$3,$3)
           ON CONFLICT (org_id, code) DO UPDATE SET code = EXCLUDED.code RETURNING id`,
          [newId(), orgId, input.costCode])).rows[0].id;
      }
      return (await c.query(
        `UPDATE expenses SET description = COALESCE($2, description), amount = COALESCE($3, amount),
                cost_code_id = COALESCE($4, cost_code_id)
          WHERE id = $1 RETURNING id, ref_no AS "refNo"`,
        [req.params.id, input.description ?? null, input.amount ?? null, costCodeId])).rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

accountsRouter.delete("/expenses/:id", async (req, res, next) => {
  try {
    await withTenant(req.auth!.orgId, async (c) => {
      await pendingExpense(c, req.auth!, req.params.id);
      await c.query(`DELETE FROM expenses WHERE id = $1`, [req.params.id]);
    });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});

/**
 * POST /invoices/:id/cancel — the Owner withdraws a bill raised by mistake.
 * Allowed only before any payment; the books get an equal and opposite entry
 * (nothing is deleted), so the trial balance still tells the whole story.
 */
accountsRouter.post("/invoices/:id/cancel", OWNER, async (req, res, next) => {
  try {
    const { orgId, userId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT ref_no AS "refNo", status, taxable_value AS taxable, cgst, sgst, igst,
                retention_amt AS ret FROM invoices WHERE id = $1`, [req.params.id]);
      const inv = r.rows[0];
      if (!inv) throw new AppError(404, "NOT_FOUND", "Bill not found");
      if (inv.status !== "SUBMITTED")
        throw new AppError(409, "CONFLICT", "Only a bill with no payment against it can be cancelled");
      await c.query(`UPDATE invoices SET status = 'CANCELLED' WHERE id = $1`, [req.params.id]);
      const tax = r2(Number(inv.cgst) + Number(inv.sgst) + Number(inv.igst));
      const reversal = invoiceJournal(Number(inv.taxable), tax, Number(inv.ret ?? 0))
        .map((l) => ({ account: l.account, debit: l.credit, credit: l.debit }));
      await postJournal(c, orgId, `${inv.refNo} cancelled`, "INVOICE", req.params.id, reversal);
      await c.query(
        `INSERT INTO approval_actions (id, org_id, entity_type, entity_id, action, actor_id, note)
         VALUES ($1,$2,'INVOICE',$3,'CANCELLED',$4,$5)`,
        [newId(), orgId, req.params.id, userId, req.body?.note ?? null]);
      return { id: req.params.id, status: "CANCELLED" };
    });
    res.json(out);
  } catch (err) { next(err); }
});
