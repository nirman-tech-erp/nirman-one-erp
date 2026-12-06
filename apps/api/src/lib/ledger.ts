import type pg from "pg";
import { AppError, r2 } from "@erp/shared";
import { newId } from "@erp/db";

/** Minimal seeded chart; tenants extend it. Codes are stable references. */
const SEED: Array<[string, string, string]> = [
  ["1100", "Bank", "ASSET"],
  ["1200", "Accounts Receivable", "ASSET"],
  ["1210", "Retention Receivable", "ASSET"],
  ["2100", "Accounts Payable", "LIABILITY"],
  ["2200", "GST Output Payable", "LIABILITY"],
  ["2210", "TDS Payable", "LIABILITY"],
  ["4000", "Contract Revenue", "INCOME"],
  ["5000", "Project Expenses", "EXPENSE"],
];

export async function ensureAccount(c: pg.PoolClient, orgId: string, code: string): Promise<string> {
  const found = await c.query("SELECT id FROM chart_of_accounts WHERE code = $1", [code]);
  if (found.rowCount) return found.rows[0].id;
  const seed = SEED.find((s) => s[0] === code);
  if (!seed) throw new AppError(500, "INTERNAL", `Unknown account code ${code}`);
  const id = newId();
  await c.query(
    "INSERT INTO chart_of_accounts (id, org_id, code, name, type) VALUES ($1,$2,$3,$4,$5)",
    [id, orgId, seed[0], seed[1], seed[2]],
  );
  return id;
}

export interface JournalLine {
  account: string; // COA code
  debit?: number;
  credit?: number;
}

/**
 * The double-entry invariant (FR-ACC-01) lives here: a journal whose
 * debits and credits do not balance to the paisa is rejected before
 * any row is written. Callers are already inside a withTenant txn,
 * so a throw rolls everything back.
 */
export async function postJournal(
  c: pg.PoolClient,
  orgId: string,
  memo: string,
  sourceType: string,
  sourceId: string,
  lines: JournalLine[],
): Promise<string> {
  const debit = r2(lines.reduce((s, l) => s + (l.debit ?? 0), 0));
  const credit = r2(lines.reduce((s, l) => s + (l.credit ?? 0), 0));
  if (debit !== credit || debit <= 0) {
    throw new AppError(500, "INTERNAL", `Unbalanced journal: Dr ${debit} vs Cr ${credit}`);
  }
  const journalId = newId();
  await c.query(
    "INSERT INTO journal_entries (id, org_id, memo, source_type, source_id) VALUES ($1,$2,$3,$4,$5)",
    [journalId, orgId, memo, sourceType, sourceId],
  );
  for (const l of lines) {
    await c.query(
      "INSERT INTO ledger_entries (id, org_id, journal_id, account_id, debit, credit) VALUES ($1,$2,$3,$4,$5,$6)",
      [newId(), orgId, journalId, await ensureAccount(c, orgId, l.account), r2(l.debit ?? 0), r2(l.credit ?? 0)],
    );
  }
  return journalId;
}

/** Dr AR (net) + Dr Retention / Cr Revenue (work value) + Cr GST Output. */
export function invoiceJournal(taxable: number, tax: number, retentionAmt: number): JournalLine[] {
  return [
    { account: "1200", debit: r2(taxable + tax) },
    ...(retentionAmt > 0 ? [{ account: "1210", debit: retentionAmt }] : []),
    { account: "4000", credit: r2(taxable + retentionAmt) },
    { account: "2200", credit: tax },
  ];
}

/** RECEIPT: Dr Bank / Cr AR. DISBURSEMENT: Dr AP / Cr Bank + Cr TDS Payable. */
export function paymentJournal(direction: "RECEIPT" | "DISBURSEMENT", amount: number, tds: number): JournalLine[] {
  if (direction === "RECEIPT") {
    return [
      { account: "1100", debit: amount },
      { account: "1200", credit: amount },
    ];
  }
  return [
    { account: "2100", debit: amount },
    { account: "1100", credit: r2(amount - tds) },
    ...(tds > 0 ? [{ account: "2210", credit: tds }] : []),
  ];
}

/** Approved expense accrues: Dr Project Expenses / Cr AP. */
export function expenseJournal(amount: number): JournalLine[] {
  return [
    { account: "5000", debit: amount },
    { account: "2100", credit: amount },
  ];
}
