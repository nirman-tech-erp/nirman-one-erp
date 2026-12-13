-- Three roles only: Owner, Project Manager, Site Engineer.
--
-- Existing people are moved to the closest new role:
--   Site Supervisor, Store Keeper  -> Site Engineer (they work on site)
--   Estimator                      -> Project Manager
--   Accountant, Subcontractor, Client -> deactivated (as Site Engineer, the
--     least-privileged role), so nobody silently gains access. The owner can
--     re-activate them with a new role from the Team screen.

UPDATE memberships SET role = 'SITE_ENGINEER'
 WHERE role IN ('SITE_SUPERVISOR', 'STORE_KEEPER');

UPDATE memberships SET role = 'PROJECT_MANAGER'
 WHERE role = 'ESTIMATOR';

UPDATE memberships SET role = 'SITE_ENGINEER', active = false
 WHERE role IN ('ACCOUNTANT', 'SUBCONTRACTOR', 'CLIENT');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'memberships_role_check') THEN
    ALTER TABLE memberships ADD CONSTRAINT memberships_role_check
      CHECK (role IN ('OWNER_ADMIN', 'PROJECT_MANAGER', 'SITE_ENGINEER'));
  END IF;
END $$;

-- Project Managers approve purchase orders up to this amount (before GST);
-- anything larger needs the Owner. Expenses already have their own limit.
ALTER TABLE org_settings
  ADD COLUMN IF NOT EXISTS po_approval_limit NUMERIC(14,2) NOT NULL DEFAULT 500000;
