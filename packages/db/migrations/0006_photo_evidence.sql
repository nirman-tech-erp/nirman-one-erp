-- 0006_photo_evidence.sql
-- Closes the PRD/schema gap on clock-in photos (the Packaging decision
-- already assumed them) and adds work-completion photos on tasks.
-- Additive only — 0001–0005 are untouched.

-- ---------- clock-in / clock-out ----------
-- in_photo_doc_id is required by the API at clock-in. Nullable in SQL
-- because rows created before this migration have no photo, and a NOT NULL
-- would break them; enforcement lives in ClockInSchema, matching the way
-- InspectionResultSchema enforces inspection evidence.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS in_photo_doc_id  TEXT;

-- Clock-out photo stays optional by design. Identity is established at
-- clock-in; clock-out is already time-stamped and geofenced, and demanding
-- a second selfie from a crew leaving together at the end of a shift buys
-- little and costs queueing time on site.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS out_photo_doc_id TEXT;

-- ---------- work completion evidence ----------
-- Distinct from both attendance (clock-in) and formal sign-off
-- (inspections, which stay milestone-tied with a PASS/FAIL call).
-- This is "here is the work I finished".
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completion_photo_doc_id TEXT;

-- Off by default: "call the vendor" has nothing worth photographing.
-- Set true on field tasks where proof of work is wanted.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS requires_photo BOOLEAN NOT NULL DEFAULT false;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
