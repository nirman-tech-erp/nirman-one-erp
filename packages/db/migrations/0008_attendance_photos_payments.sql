-- 0008: daily labour attendance, stored photos, part payments on bills.
-- Additive only — earlier migrations are untouched.

-- ---------- photos ----------
-- Photos are kept in the database itself. The app resizes them in the
-- browser first (about 200 KB each), and this way they survive a redeploy on
-- hosts with no permanent disk, and are covered by the same backups and
-- tenant isolation as everything else.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS content BYTEA;

-- An expense can carry a photo of the bill / receipt.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_doc_id TEXT;

-- ---------- workers on each site ----------
CREATE TABLE IF NOT EXISTS workers (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  name        TEXT NOT NULL,
  trade       TEXT NOT NULL DEFAULT 'Helper',   -- Mason, Helper, Carpenter, Bar bender…
  contractor  TEXT,                              -- labour contractor they come through
  phone       TEXT,
  daily_wage  NUMERIC(10,2),                     -- set by managers; never shown to engineers
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workers_project_idx ON workers(org_id, project_id, active);

-- ---------- one mark per worker per day ----------
-- P = present, H = half day, A = absent. A day with no row has not been marked.
CREATE TABLE IF NOT EXISTS attendance (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  project_id     TEXT NOT NULL REFERENCES projects(id),
  worker_id      TEXT NOT NULL REFERENCES workers(id),
  att_date       DATE NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('P', 'H', 'A')),
  overtime_hours NUMERIC(4,1) NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0 AND overtime_hours <= 12),
  marked_by_id   TEXT NOT NULL,
  marked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (worker_id, att_date)
);
CREATE INDEX IF NOT EXISTS attendance_project_date_idx ON attendance(org_id, project_id, att_date);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['workers', 'attendance']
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

-- ---------- part payments ----------
-- A bill used to become PAID on any receipt. Now: SUBMITTED → PARTLY_PAID →
-- PAID as receipts add up, or CANCELLED if withdrawn before any payment.
-- Bills already marked PAID keep that status.
CREATE INDEX IF NOT EXISTS payments_invoice_idx ON payments(org_id, invoice_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
