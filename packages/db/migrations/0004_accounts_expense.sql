-- 0004 · Phase 5: Accounts & Expense + approval trail + org settings

CREATE TABLE IF NOT EXISTS org_settings (
  org_id TEXT PRIMARY KEY,
  state_code TEXT NOT NULL DEFAULT '27',
  expense_approval_limit NUMERIC(14,2) NOT NULL DEFAULT 50000
);

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  code TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  parent_id TEXT REFERENCES chart_of_accounts(id),
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  entry_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  memo TEXT, source_type TEXT, source_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  journal_id TEXT NOT NULL REFERENCES journal_entries(id),
  account_id TEXT NOT NULL REFERENCES chart_of_accounts(id),
  debit NUMERIC(14,2) NOT NULL DEFAULT 0,
  credit NUMERIC(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS le_acct_idx ON ledger_entries(org_id, account_id);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  ref_no TEXT NOT NULL, type TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  invoice_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  place_of_supply TEXT,
  work_value NUMERIC(14,2), retention_pct NUMERIC(5,2), retention_amt NUMERIC(14,2),
  taxable_value NUMERIC(14,2) NOT NULL,
  cgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst NUMERIC(14,2) NOT NULL DEFAULT 0,
  total NUMERIC(14,2) NOT NULL,
  idempotency_key TEXT UNIQUE,
  UNIQUE (org_id, ref_no)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  ref_no TEXT NOT NULL, direction TEXT NOT NULL,
  invoice_id TEXT REFERENCES invoices(id),
  vendor_id TEXT REFERENCES vendors(id),
  amount NUMERIC(14,2) NOT NULL,
  tds_section TEXT, tds_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  method TEXT, paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reconciled BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT UNIQUE,
  UNIQUE (org_id, ref_no)
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cost_codes (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  code TEXT NOT NULL, name TEXT NOT NULL,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  ref_no TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
  submitted_by_id TEXT NOT NULL,
  category_id TEXT REFERENCES expense_categories(id),
  cost_code_id TEXT REFERENCES cost_codes(id),
  description TEXT NOT NULL, amount NUMERIC(14,2) NOT NULL,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  receipt_doc_id TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  offline_synced BOOLEAN NOT NULL DEFAULT false,
  client_ref TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref_no)
);
CREATE INDEX IF NOT EXISTS exp_proj_idx ON expenses(org_id, project_id, status);

CREATE TABLE IF NOT EXISTS approval_actions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  action TEXT NOT NULL, actor_id TEXT NOT NULL,
  note TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS aa_entity_idx ON approval_actions(org_id, entity_type, entity_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_settings','chart_of_accounts','journal_entries','ledger_entries',
    'invoices','payments','expense_categories','cost_codes','expenses','approval_actions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
  END LOOP;
END $$;
-- org_settings keys by org_id itself
DROP POLICY IF EXISTS tenant_isolation ON org_settings;
CREATE POLICY tenant_isolation ON org_settings
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
