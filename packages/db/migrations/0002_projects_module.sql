-- 0002_projects_module.sql · Phase 3: Projects module tables
-- sites included here because clock-in geofencing depends on them.

CREATE TABLE IF NOT EXISTS sites (
  id                TEXT PRIMARY KEY,
  org_id            TEXT NOT NULL,
  name              TEXT NOT NULL,
  project_id        TEXT REFERENCES projects(id),
  geofence_lat      NUMERIC(9,6),
  geofence_lng      NUMERIC(9,6),
  geofence_radius_m INT
);

CREATE TABLE IF NOT EXISTS project_phases (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  name       TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  start_date TIMESTAMPTZ,
  end_date   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  phase_id    TEXT REFERENCES project_phases(id),
  title       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'TODO',
  due_date    TIMESTAMPTZ,
  assignee_id TEXT
);

CREATE TABLE IF NOT EXISTS milestones (
  id          TEXT PRIMARY KEY,
  org_id      TEXT NOT NULL,
  project_id  TEXT NOT NULL REFERENCES projects(id),
  name        TEXT NOT NULL,
  target_date TIMESTAMPTZ,
  achieved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS daily_logs (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  project_id     TEXT NOT NULL REFERENCES projects(id),
  author_id      TEXT NOT NULL,
  log_date       DATE NOT NULL,
  notes          TEXT NOT NULL,
  manpower_count INT,
  weather        TEXT,
  offline_synced BOOLEAN NOT NULL DEFAULT false,
  client_ref     TEXT UNIQUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daily_logs_proj_date_idx ON daily_logs(org_id, project_id, log_date);

CREATE TABLE IF NOT EXISTS time_entries (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  project_id     TEXT NOT NULL REFERENCES projects(id),
  user_id        TEXT NOT NULL,
  clock_in_at    TIMESTAMPTZ NOT NULL,
  clock_out_at   TIMESTAMPTZ,
  in_lat         NUMERIC(9,6),
  in_lng         NUMERIC(9,6),
  out_lat        NUMERIC(9,6),
  out_lng        NUMERIC(9,6),
  geofence_ok    BOOLEAN,
  reviewed       BOOLEAN NOT NULL DEFAULT false,
  offline_synced BOOLEAN NOT NULL DEFAULT false,
  client_ref     TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS time_entries_proj_idx ON time_entries(org_id, project_id, clock_in_at);

CREATE TABLE IF NOT EXISTS inspection_checklists (
  id              TEXT PRIMARY KEY,
  org_id          TEXT NOT NULL,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  milestone_id    TEXT REFERENCES milestones(id),
  title           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'PENDING',
  inspected_by_id TEXT,
  inspected_at    TIMESTAMPTZ,
  client_ref      TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS inspection_items (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL,
  checklist_id TEXT NOT NULL REFERENCES inspection_checklists(id),
  description  TEXT NOT NULL,
  result       TEXT NOT NULL DEFAULT 'PENDING',
  photo_doc_id TEXT,
  remark       TEXT
);

CREATE TABLE IF NOT EXISTS leads (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL,
  name          TEXT NOT NULL,
  phone         TEXT,
  source        TEXT,
  status        TEXT NOT NULL DEFAULT 'NEW',
  site_visit_at TIMESTAMPTZ,
  notes         TEXT,
  project_id    TEXT REFERENCES projects(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  uploaded_by_id TEXT,
  entity_type    TEXT NOT NULL,
  entity_id      TEXT NOT NULL,
  file_name      TEXT NOT NULL,
  mime_type      TEXT NOT NULL,
  size_bytes     INT NOT NULL,
  storage_key    TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_entity_idx ON documents(org_id, entity_type, entity_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sites','project_phases','tasks','milestones','daily_logs',
    'time_entries','inspection_checklists','inspection_items','leads','documents']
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
