# Changelog

All notable changes to this project. Semantic versioning begins once code exists (Phase 2 onward). Phase numbering follows Master Prompt v2 (Phase 0 = Discovery, Phase 1 = Architecture).

## [Unreleased]

### Sessions no longer die after 15 minutes · 2026-07-30
- Access tokens expire in 15 minutes and the web client never renewed them, so a page left open simply stopped working — every request failing while the UI still looked signed in. A 401 now triggers one silent refresh against the httpOnly cookie and retries the original request; only if that fails is the session ended and the user returned to sign-in. Concurrent 401s share a single refresh, so a page with several requests in flight cannot invalidate its own new token through rotation. This became possible once the API moved behind the same-origin proxy — the refresh cookie was previously cross-origin.
- Verified end to end: expired token → 401 → refresh → retried request returns 200.

### Fixed · 2026-07-30
- Web client now trims whitespace and trailing slashes from `NEXT_PUBLIC_API_URL`. On Windows, `set VAR=value && command` includes the space before the `&&` in the value, producing a URL with a space in the middle and an opaque "Failed to parse URL" error at sign-in.

### Photo evidence + Planning UI · 2026-07-29

**Added**
- Migration 0006 (additive only): `time_entries.in_photo_doc_id` / `out_photo_doc_id`, `tasks.completion_photo_doc_id`, `tasks.requires_photo`.
- **FR-PRJ-09 clock-in selfie** — required by `ClockInSchema`, rejected outright rather than allowing a photo-pending row. Photos upload unattached and are bound to the row on creation, with a mime-type check. Clock-out photo optional by design (reasoning recorded in the migration and PRD).
- **FR-PRJ-10 work-completion photo** — per-task `requiresPhoto`; a flagged task cannot reach 100% without one. Partial progress is unaffected.
- **Planning UI** — the biggest gap now closed: Gantt with baseline-vs-planned bars, critical path in amber, progress fill and completion-photo markers; look-ahead board showing owner, float, critical flag and blockers; material forecast screen with need / on site / ordered / short and an order-by date.

**Fixed**
- `PATCH /tasks/:id/progress` returned 500 — Postgres could not deduce a consistent type for a parameter used both as an assignment and inside a CASE. The route had never been exercised end-to-end before; the new photo tests caught it. Parameters now explicitly cast.

**Verified:** 51/51 tests (7 new photo-evidence integration tests). Production `next build` passes with `/projects/[id]/planning` at 4.6 kB. Live: all fields the three screens read confirmed present, critical path 2/3 with 7 days float on the slack branch, duration-weighted rollup 27.78%.

**Not built (Section 5):** CRM enrichment declined — D2 confirmed unchanged, leads stay lightweight. Recorded in PRD and checklist so it is not re-proposed.

### Seeding your own company · 2026-07-29
- `scripts/seed-my-company.mjs` (`npm run seed:mine -- you@email.com yourpassword`) signs in as an existing user and fills **their** company with a project, two-line purchase order, MRN and issue slip, an RA bill with retention, and two expenses — one above the owner-approval threshold. `npm run demo` registers a fresh company each run, so its data lands in a different tenant and never appears on your dashboard; this closes that gap.

### Project context switching · 2026-07-28
- Every list endpoint (`/purchase-orders`, `/invoices`, `/expenses`, `/stock/ledger`) now accepts an optional `?projectId=`, so the same five pages serve both the company-wide view and a single site. Role scoping applies underneath: a filter can never widen what someone is allowed to see.
- Navigation model settled: one project switcher in the top bar rather than two separate page sets. Owner and Accountant land on the portfolio; project-scoped roles land in their site, and go straight in when they only have one.
- Verified: same endpoint returns 2 POs company-wide, 1 per project when filtered. Suite 44/44.

### Team & permissions · 2026-07-28

**Added**
- Roles reworked for Indian construction: **Site Engineer** and **Store Keeper** added (the store keeper owns MRN and Issue Slips — previously nobody did), alongside Owner/Admin, Project Manager, Site Supervisor, Estimator, Accountant, Subcontractor and Client.
- **Project scoping by role.** Owner and Accountant see the whole company; everyone else sees only the sites they are assigned to. One person can be on many projects, and assignments are added or revoked individually.
- Team API: `GET /team`, `POST /team` (Owner only — creates the login, sets the role, assigns projects in one call), `PATCH /team/:userId` (change role, deactivate), `GET|POST /team/:userId/projects`, `DELETE /team/:userId/projects/:projectId`, and `GET /me` for what the signed-in person may see and do.
- Guard rails: the last remaining owner cannot be demoted or deactivated; non-owners cannot add people; every team change is audit-logged.
- Scoping now applies to the project list, single-project reads and the portfolio rollup — a site engineer on one tower cannot read another site's rates or margins, even by direct link.
- **Verified:** 44/44 tests, including six covering role assignment, cross-project invisibility, multi-site assignment and the last-owner protection.

### Fixed · 2026-07-28
- **Environment file not found by the API.** `npm run dev` starts the API with its working directory at `apps/api`, so `import "dotenv/config"` looked for `apps/api/.env` and silently missed the `.env` at the repo root. Every database call then failed with a generic 500. The entrypoint now resolves the root `.env` explicitly (app-local file still takes precedence) and validates `DATABASE_URL` and `JWT_SECRET` at startup, exiting with instructions rather than booting into a broken state. Sandbox runs had always passed these as inline variables, which is why neither this nor the CORS bug surfaced earlier.

### Fixed · 2026-07-28
- **CORS**: the API sent no cross-origin headers, so every browser call from the web app on :3000 to the API on :4000 failed as "Failed to fetch". Sandbox verification had used curl, which ignores CORS, so it went unnoticed. Origins on localhost and private LAN ranges are now allowed (so a phone on the same WiFi can reach it); set `WEB_ORIGIN` to pin it to one domain in production. Untrusted origins get no header. Four regression tests added — suite now 38/38.

### Planning module · 2026-07-25

**Added**
- Migration 0005: task durations, planned/baseline/actual dates, progress; `task_dependencies` (finish-to-start with lag, forced RLS); BOQ→stock-item link; per-material lead times.
- Scheduling engine in `@erp/shared`: forward pass for dates, backward pass for float and critical path, dependency-cycle rejection, duration-weighted progress rollup, slip against baseline. Calendar days, not working days — Indian sites run six or seven.
- Planning API under Projects: task create, dependency link (cycle-guarded), progress update, `GET /schedule`, `POST /baseline`, `GET /look-ahead?weeks=`, `GET /material-forecast?weeks=`.
- **Verified:** 34/34 tests (9 new scheduling tests against hand-worked critical-path examples). Live: 4-task network computed float 7 on the slack branch, rejected a cycle, measured a 6-day slip after a critical-task overrun, listed blockers in look-ahead, and forecast a 1,200-bag cement shortfall with an order-by date already in the past.

**Decision D5** — planning stays under Projects (five-page navigation preserved); no resource levelling, SS/FF/SF links or working-day calendars in v1.

### Fixes · 2026-07-25
- `npm run db:migrate` rewritten as a cross-platform Node runner (`scripts/migrate.mjs`). The previous command was bash-only — it failed on Windows and applied just the first of four migrations. It now creates the database if missing, applies every migration in order inside a transaction, records what has run so re-running is safe, and explains connection failures in plain language.
- Documented running PostgreSQL natively, without Docker, for machines where hardware virtualisation is unavailable. Verified: 25/25 tests and the full demo pass against a Docker-free database.
- `.env.example` rewritten with plain-language comments; Redis marked optional since nothing uses it yet.

### Live demo · 2026-07-19
- `scripts/demo.mjs` (`npm run demo`) replays the entire verified product loop and prints a transcript; `DEMO.md` is a captured live run with the web dashboard serving.

### Phase 6 — Web dashboard (slice) · 2026-07-19

**Added**
- apps/web (Next.js 15 + React 19 + Tailwind 4): login/register, auth-guarded five-page shell matching the prototype design, and live pages — portfolio rollup table with ₹/sqft tags, project rollup detail, PO list, stock ledger with low-stock alerts, trial balance with balanced pill, GST/RA invoice list, expenses with attributed approvals and a working Approve action.
- API additions: GET /purchase-orders, GET /invoices, GET /expenses (with last approver).
- **Verified:** production next build (8 routes) · / → /login redirect · login/projects/accounts serve 200 · API suite still 25/25 with real data on the new endpoints.

**Remaining in Phase 6** (Claude Code): field-ops UI, PO/invoice forms, client-portal pages, shadcn polish, Capacitor/Tauri wraps.

### Phase 4–5 — Purchase/Stock + Accounts/Expense (slice) · 2026-07-19

**Added**
- Migrations 0003/0004: vendors, BOQ, POs+lines, stock items/movements, chart of accounts, journals+ledger, invoices, payments, expenses, cost codes, approval_actions, org_settings — all forced-RLS.
- Tax engine (GST_IN): intra/inter-state CGST-SGST/IGST split, RA-bill retention math, TDS on disbursements.
- Double-entry ledger service: unbalanced journals rejected atomically; standard postings for invoices, payments, expenses; trial-balance endpoint.
- Purchase flow with Idempotency-Key support; MRN/Issue stock docs with on-hand guard and low-stock ledger; BOQ committed-vs-estimated.
- Threshold-gated expense approvals with attributed, append-only ApprovalAction trail (approve + reverse).
- Real per-project rollup + /reports/portfolio (the sketch table as an API) with CLIENT/SUBCONTRACTOR resource scoping.
- GitHub Actions CI (typecheck → migrate → 25 tests → dependency audit) and LAUNCH-CHECKLIST.md for the non-backend Phase 6–7 work.
- **Verified:** 25/25 tests · live 15-step financial flow with balanced trial balance (Dr = Cr = ₹28,82,400) and live ₹/sqft rollup (11.2).

### Phase 3 — Projects module (slice) · 2026-07-08

**Added**
- Migration 0002: sites (with geofence), project_phases, tasks, milestones, daily_logs, time_entries, inspection_checklists/items, leads, documents — all forced-RLS.
- Field API: daily logs, clock-in/out with haversine geofence flag (advisory, supervisor-reviewable), inspections with enforced photo evidence and automatic checklist rollup, sites, documents (dev storage driver), leads capture + convert-to-project.
- `POST /sync/batch` — idempotent offline replay keyed on clientRef (D4/FR-PRJ-08).
- **Verified:** 18/18 tests (unit + RLS + integration) · live smoke: fence in/out flags, duplicate-safe replay, photo-required rejection, checklist PASS rollup.

**Remaining in Phase 3** (Claude Code): phases/tasks/milestones CRUD routes, S3 presigned uploads, module UI.

### Phase 2 — Foundations (slice) · 2026-07-08

**Added**
- Monorepo (`apps/api`, `packages/db`, `packages/shared`) with docker-compose, env template, workspace + turbo config.
- Auth per ADR-001: org registration, login with org selection, argon2id hashing, 15-min JWTs, rotating refresh tokens with reuse-detection (family revocation), logout, rate limiting, audit logging.
- Tenancy per ADR-002: migration 0001 with FORCE Row-Level Security, `NOBYPASSRLS` app role, self-scoped membership read policy; `withTenant`/`withUser` transaction helpers.
- Projects resource: cursor pagination, `PRJ-2026-0001` sequential refs, rollup endpoint with the dashboard shape.
- **Verified:** strict `tsc` clean · 8/8 unit tests · 5/5 RLS isolation tests on Postgres 16 as `app_user` · live API smoke test end-to-end.

**Remaining in Phase 2** (Claude Code): web UI shell, onboarding UI, CI, remaining 30 tables via `prisma migrate diff`, Prisma client adoption, Redis rate limiting, TOTP MFA.

### Phase 1 — Architecture · 2026-07-08

**Added**
- `schema.prisma` — 37 models / 15 enums covering all modules; validated against the Prisma 7 parser (connection URL moves to `prisma.config.ts` per Prisma 7).
- `ARCHITECTURE.md` — monorepo layout, ER diagram, API contract, RLS tenancy enforcement, tax-regime layer, offline-sync design.
- `ADRs.md` — ADR-001 Auth (self-hosted Auth.js), ADR-002 Tenancy (shared DB + RLS), ADR-003 Hosting (AWS ap-south-1 + Vercel bom1), ADR-004 Desktop shell (Tauri v2). All Accepted.
- `REQUIREMENTS.md` — numbered FR/NFR requirements file traceable from Master Prompt v2 + PRD v0.3.
- `README.md` — bundle orientation, planned quickstart, Claude Code kickoff steps.
- `construction-erp-prototype.jsx` updated to **v2** — attributed approve/reverse on expenses (FR-FND-05), clock-in attendance with selfie + geofence review flags (FR-PRJ-04/05), inspection checklists with photo-required indicators (FR-PRJ-06). Mock data only; real backend arrives Phases 2–3.

### Phase 0 — Discovery · 2026-07-07 → 2026-07-08

**Added**
- `PRD.md` v0.1 → v0.2 (India localization: GST/TDS/RA bills replace AIA/lien waivers; Tally, not QuickBooks) → v0.3 (Master Prompt v2 merged; clock-in, inspections, ApprovalAction, equipment, BOQ tie-back, packaging via Capacitor + Tauri).
- `construction-erp-prototype.jsx` — interactive five-page baseline with live ₹/sqft and ₹/unit math on Indian sample data.

**Decided**
- D1 double-entry core, Tally export as fast-follow · D2 sales-assisted GTM · D3 contractor ops only · D4 offline = logs/time/inspections/expenses · Market = India (ap-south-1 residency).

**Notes**
- Reference wireframe image never attached; prototype now supersedes it as the validated UI baseline.
- Next gate: owner review of this pack, then Phase 2 (Foundations) in Claude Code.
