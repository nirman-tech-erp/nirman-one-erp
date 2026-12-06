-- 0003 · Phase 4: Order/Purchase & Inventory/Stock

CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  name TEXT NOT NULL, gstin TEXT, pan TEXT, phone TEXT, email TEXT,
  party_type TEXT NOT NULL DEFAULT 'COMPANY'
);

CREATE TABLE IF NOT EXISTS boq_items (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  code TEXT NOT NULL, description TEXT NOT NULL, unit TEXT NOT NULL,
  est_qty NUMERIC(12,3) NOT NULL, est_rate NUMERIC(14,2) NOT NULL,
  UNIQUE (org_id, project_id, code)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  ref_no TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  status TEXT NOT NULL DEFAULT 'DRAFT',
  order_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT, idempotency_key TEXT UNIQUE,
  UNIQUE (org_id, ref_no)
);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  stock_item_id TEXT, boq_item_id TEXT REFERENCES boq_items(id),
  description TEXT NOT NULL, hsn TEXT,
  qty NUMERIC(12,3) NOT NULL, unit TEXT NOT NULL,
  rate NUMERIC(14,2) NOT NULL, gst_pct NUMERIC(5,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pol_po_idx ON purchase_order_lines(org_id, po_id);

CREATE TABLE IF NOT EXISTS stock_items (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  name TEXT NOT NULL, hsn TEXT, unit TEXT NOT NULL,
  min_level NUMERIC(12,3), avg_rate NUMERIC(14,2)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
  ref_no TEXT NOT NULL, type TEXT NOT NULL,
  stock_item_id TEXT NOT NULL REFERENCES stock_items(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  project_id TEXT REFERENCES projects(id),
  po_id TEXT REFERENCES purchase_orders(id),
  qty NUMERIC(12,3) NOT NULL, rate NUMERIC(14,2),
  moved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref_no)
);
CREATE INDEX IF NOT EXISTS sm_item_site_idx ON stock_movements(org_id, stock_item_id, site_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendors','boq_items','purchase_orders','purchase_order_lines','stock_items','stock_movements']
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
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
