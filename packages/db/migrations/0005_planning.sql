-- 0005_planning.sql · Planning & scheduling under Projects
-- Three capabilities stack on this: schedule → look-ahead → material forecast.

-- ---------- schedule fields on tasks ----------
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS duration_days  INT NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_start  DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_end    DATE;
-- baseline = the plan as approved; never moves once set, so slip is measurable
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS baseline_start DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS baseline_end   DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS actual_start   DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS actual_end     DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS progress_pct   NUMERIC(5,2) NOT NULL DEFAULT 0;
-- links a work item to the BOQ line it consumes, and how much of it
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS boq_item_id    TEXT REFERENCES boq_items(id);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS qty_planned    NUMERIC(12,3);

CREATE INDEX IF NOT EXISTS tasks_schedule_idx ON tasks(org_id, project_id, planned_start);

-- ---------- dependencies ----------
-- v1 supports finish-to-start only; the type column leaves room for
-- SS/FF/SF later without another migration.
CREATE TABLE IF NOT EXISTS task_dependencies (
  id             TEXT PRIMARY KEY,
  org_id         TEXT NOT NULL,
  predecessor_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  successor_id   TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  type           TEXT NOT NULL DEFAULT 'FS',
  lag_days       INT  NOT NULL DEFAULT 0,
  UNIQUE (predecessor_id, successor_id),
  CHECK (predecessor_id <> successor_id)
);
CREATE INDEX IF NOT EXISTS task_dep_succ_idx ON task_dependencies(org_id, successor_id);

-- ---------- material planning joins ----------
-- BOQ lines point at the stock item they draw down, so a scheduled task
-- can be converted into a dated material requirement.
ALTER TABLE boq_items  ADD COLUMN IF NOT EXISTS stock_item_id  TEXT REFERENCES stock_items(id);
-- how many days ahead this material must be ordered
ALTER TABLE stock_items ADD COLUMN IF NOT EXISTS lead_time_days INT NOT NULL DEFAULT 7;

-- ---------- project planning dates ----------
ALTER TABLE projects ADD COLUMN IF NOT EXISTS baseline_set_at TIMESTAMPTZ;

-- ---------- RLS on the new table ----------
ALTER TABLE task_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_dependencies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON task_dependencies;
CREATE POLICY tenant_isolation ON task_dependencies
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
