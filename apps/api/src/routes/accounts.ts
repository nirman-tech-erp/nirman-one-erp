import { Router } from "express";
import {
  AppError, ExpenseCreateSchema, InvoiceCreateSchema, PaymentSchema,
  formatRef, gstSplit, r2, raBillCompute, tdsCompute,
} from "@erp/shared";
import { newId, nextRef, withTenant } from "@erp/db";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { scopeFor } from "./team.js";
import {
  expenseJournal, invoiceJournal, paymentJournal, postJournal,
} from "../lib/ledger.js";

export const accountsRouter = Router();
accountsRouter.use(requireAuth);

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
  requireRole("OWNER_ADMIN", "ACCOUNTANT", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = InvoiceCreateSchema.parse(req.body);
      const idem = req.header("Idempotency-Key") ?? null;
      const { orgId } = req.auth!;
      const inv = await withTenant(orgId, async (c) => {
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
  requireRole("OWNER_ADMIN", "ACCOUNTANT"),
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
        const tds = input.direction === "DISBURSEMENT" ? tdsCompute(input.amount, input.tdsPct) : 0;
        const refNo = formatRef("PAY", yr(), await nextRef(c, orgId, "PAY", yr()));
        const id = newId();
        await c.query(
          `INSERT INTO payments (id, org_id, ref_no, direction, invoice_id, vendor_id, amount, tds_section, tds_amount, method, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, orgId, refNo, input.direction, input.invoiceId ?? null, input.vendorId ?? null,
           input.amount, input.tdsSection ?? null, tds, input.method ?? null, idem],
        );
        if (input.direction === "RECEIPT") {
          await c.query(`UPDATE invoices SET status = 'PAID' WHERE id = $1`, [input.invoiceId]);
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

accountsRouter.post("/expenses/:id/approve", async (req, res, next) => {
  try {
    const { orgId, userId, role } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const e = await c.query(
        `SELECT id, amount, status FROM expenses WHERE id = $1`, [req.params.id]);
      if (!e.rowCount) throw new AppError(404, "NOT_FOUND", "Expense not found");
      if (e.rows[0].status !== "PENDING")
        throw new AppError(409, "CONFLICT", `Expense is ${e.rows[0].status}`);
      const { limit } = await orgSettings(c, orgId);
      const amount = Number(e.rows[0].amount);
      const allowed =
        role === "OWNER_ADMIN" ||
        (amount <= limit && role === "PROJECT_MANAGER");
      if (!allowed) {
        throw new AppError(403, "FORBIDDEN",
          amount > limit
            ? `Amount exceeds the ₹${limit} threshold — Owner sign-off required (FR-FND-06)`
            : "Insufficient role to approve expenses");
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

/** Reversal appends — never deletes (FR-FND-05). */
accountsRouter.post(
  "/expenses/:id/reverse",
  requireRole("OWNER_ADMIN"),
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

accountsRouter.get("/approvals", async (req, res, next) => {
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

accountsRouter.get("/accounts/trial-balance", async (req, res, next) => {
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

/** GET /invoices — recent invoices (UI list). */
accountsRouter.get("/invoices", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      const r = await c.query(
        `SELECT i.id, i.ref_no AS "refNo", i.type, i.status, i.total,
                i.retention_amt AS "retentionAmt", p.name AS project, i.project_id AS "projectId"
           FROM invoices i JOIN projects p ON p.id = i.project_id
          WHERE ($1::text IS NULL OR i.project_id = $1)
            AND ($2::text[] IS NULL OR i.project_id = ANY($2))
          ORDER BY i.invoice_date DESC LIMIT 50`,
        [req.query.projectId ?? null, scope],
      );
      return r.rows.map((x) => ({ ...x, total: Number(x.total), retentionAmt: x.retentionAmt == null ? null : Number(x.retentionAmt) }));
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
                  ORDER BY a.created_at DESC LIMIT 1) AS "lastActor"
           FROM expenses e JOIN projects p ON p.id = e.project_id
          WHERE ($1::text IS NULL OR e.project_id = $1)
            AND ($2::text[] IS NULL OR e.project_id = ANY($2))
          ORDER BY e.created_at DESC LIMIT 50`,
        [req.query.projectId ?? null, scope],
      );
      return r.rows.map((x) => ({ ...x, amount: Number(x.amount) }));
    });
    res.json({ items });
  } catch (err) { next(err); }
});
