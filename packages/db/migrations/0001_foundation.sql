-- 0001_foundation.sql · Phase 2 foundation slice
-- Run as superuser: psql "$DATABASE_ADMIN_URL" -f this-file
-- Remaining tables are generated from schema.prisma via
-- `prisma migrate diff` in the continuing Claude Code session.

CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  gstin       TEXT,
  pan         TEXT,
  tax_regime  TEXT NOT NULL DEFAULT 'GST_IN',
  currency    TEXT NOT NULL DEFAULT 'INR',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  phone         TEXT,
  password_hash TEXT,
  mfa_secret    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  token_hash     TEXT NOT NULL UNIQUE,
  org_id         TEXT,
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  replaced_by_id TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS memberships (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES organizations(id),
  user_id    TEXT NOT NULL REFERENCES users(id),
  role       TEXT NOT NULL,
  active     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

CREATE TABLE IF NOT EXISTS project_access (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  membership_id TEXT NOT NULL REFERENCES memberships(id),
  project_id    TEXT NOT NULL,
  UNIQUE (membership_id, project_id)
);

CREATE TABLE IF NOT EXISTS projects (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES organizations(id),
  code             TEXT NOT NULL,
  name             TEXT NOT NULL,
  client_name      TEXT,
  city             TEXT,
  built_area_sqft  NUMERIC(12,2) NOT NULL,
  contract_value   NUMERIC(14,2),
  status           TEXT NOT NULL DEFAULT 'ACTIVE',
  start_date       TIMESTAMPTZ,
  end_date         TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE INDEX IF NOT EXISTS projects_org_status_idx ON projects(org_id, status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL,
  user_id     TEXT,
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  meta        JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_org_time_idx ON audit_logs(org_id, created_at);

CREATE TABLE IF NOT EXISTS ref_sequences (
  id     TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  year   INT  NOT NULL,
  next   INT  NOT NULL DEFAULT 1,
  UNIQUE (org_id, entity, year)
);

-- ---------- Row-Level Security (ADR-002 / FR-FND-01) ----------
-- FORCE means even the table owner obeys the policy; only
-- superusers / BYPASSRLS roles skip it — the app never uses those.

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','project_access','projects','audit_logs','ref_sequences']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
  END LOOP;
END $$;

-- A user may read their OWN membership rows before tenant context
-- exists (login / org selection). Policies are permissive (OR-ed).
CREATE POLICY self_membership_read ON memberships
  FOR SELECT USING (user_id = current_setting('app.user_id', true));

-- ---------- constrained application role ----------
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
