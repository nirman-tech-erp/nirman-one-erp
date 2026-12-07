# Nirman One — Construction ERP

> **New here?** Read [`docs/PREREQUISITES.md`](docs/PREREQUISITES.md), run `npm run doctor`, then follow the Windows setup guide in [`docs/reference/SETUP-GUIDE.pdf`](docs/reference/SETUP-GUIDE.pdf).
> Windows quick start: `setup-windows.bat` (once) → `start-windows.bat`. GitHub: [`docs/GITHUB-PUSH.md`](docs/GITHUB-PUSH.md).
> Free hosting: [`docs/DEPLOY-FREE.md`](docs/DEPLOY-FREE.md) (GitHub + Neon + Render).


Phase 2 foundation slice. Built and verified in a sandbox on 08 Jul 2026; see status below for exactly what is proven vs pending.

## Run it

Prerequisites: Node 22+ and PostgreSQL 16.

**PostgreSQL without Docker (recommended on Windows).** Docker needs hardware
virtualisation, which is disabled in BIOS on many machines and locked by IT on
corporate laptops. Installing PostgreSQL directly avoids that entirely: get the
Windows installer from postgresql.org, accept the defaults, and set a password
you'll remember. Then put that password in `.env` as `DATABASE_ADMIN_URL` and run
`npm run db:migrate` — it creates the database and applies every migration in
order. Redis is not required; nothing in the current codebase uses it yet.

**With Docker**, if virtualisation is available: `docker compose up -d` starts
PostgreSQL and Redis, then migrate as usual.

```bash
npm install
cp .env.example .env
docker compose up -d                                  # postgres :5432, redis :6379
npm run db:migrate                                    # uses DATABASE_ADMIN_URL (superuser)
npm run db:seed                                       # three prototype projects
npm run dev                                           # api on :4000
```

Try it:

```bash
curl -X POST localhost:4000/api/v1/auth/register-org \
  -H 'Content-Type: application/json' \
  -d '{"orgName":"Acme Constructions","name":"Priya","email":"p@acme.in","password":"correct horse battery"}'
# → accessToken; then:
curl -X POST localhost:4000/api/v1/projects \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"name":"Tower B","builtAreaSqFt":42000}'      # → code PRJ-2026-0001
```

Tests:

```bash
npx vitest run apps/api/tests/unit.test.ts            # no DB needed
DATABASE_URL=postgresql://app_user:app@localhost:5432/erp \
  npx vitest run apps/api/tests/rls.integration.test.ts
```

The integration suite must run as `app_user` (created by the migration, `NOBYPASSRLS`) — a superuser bypasses RLS and would make the isolation tests meaningless.

## Verified in the build sandbox

- `tsc --noEmit` clean under strict TypeScript.
- 8/8 unit tests: JWT sign/verify/tamper-reject, refresh-token hashing + 30-day expiry, argon2id hash/verify, `PO-2026-0001` ref formatting, Zod schemas.
- 5/5 RLS integration tests on real Postgres 16: no-WHERE-clause reads stay in-tenant, cross-tenant read by id returns nothing, no-context reads return zero rows, forged cross-tenant INSERT rejected by WITH CHECK, cross-tenant UPDATE touches 0 rows (FR-FND-01).
- Live API smoke test: register-org → login flows → create project with auto sequential ref → rollup shape → 401 on missing token → refresh rotation → INVALID_CREDENTIALS on bad password. Refresh reuse revokes the whole token family (theft signal).

## What this slice contains

`apps/api` — Express `/api/v1`: auth (register-org, login with org selection, rotating refresh with reuse detection, logout; rate-limited; audit-logged), projects (cursor-paginated list, create with `PRJ-YYYY-NNNN` refs, get, rollup endpoint with the dashboard shape), uniform error contract (FR-API-02).
`packages/db` — `withTenant`/`withUser`/`withGlobal` pg helpers (the RLS mechanic from ADR-002), migration `0001` (8 tables, FORCE RLS, `app_user` role), seed, plus the full 38-model `schema.prisma` + Prisma 7 config as the schema source of truth.
`packages/shared` — Zod schemas, error codes, ref formatter shared by API and (future) web.

## Remaining for Phase 2 completion (continue in Claude Code)

Web UI shell (Next.js, five-page nav per the prototype) · tenant onboarding UI · CI pipeline (typecheck, tests, dependency scan) · the other 30 tables generated from `schema.prisma` via `prisma migrate diff` · swap the pg data layer to Prisma client + adapter once engines are available (unreachable from the build sandbox; the `withTenant` GUC pattern carries over as a client extension) · Redis-backed rate limiting · MFA (TOTP) enrolment.

Kickoff message for Claude Code: *"Phase 2 foundation slice is in this repo and verified (see README). Complete Phase 2 per Master Prompt v2 §13, then pause for review."*

## Phase 3 slice — Projects module (verified 08 Jul 2026)

Migration `0002` adds sites, phases, tasks, milestones, daily logs, time entries, inspections, leads, documents — all under the same forced-RLS tenant policy. Live-verified: geofenced clock-in returns `geofenceOk: true` inside a 150 m fence and `false` outside (advisory only, entry still recorded per FR-PRJ-05) · `POST /sync/batch` replays are idempotent on `clientRef` (created → duplicate) · marking an inspection item PASS/FAIL without an attached photo document is rejected, and with one the checklist status rolls up automatically · leads convert into projects with the next `PRJ-YYYY-NNNN` ref. Test suite: 18/18 (unit + RLS + Phase 3 integration).

Remaining in Phase 3 for Claude Code: CRUD routes for phases/tasks/milestones (tables ready), real S3 presigned document upload (dev driver stubbed), the mobile/web UI for all of it.

## Phase 4–5 slice — Purchase/Stock + Accounts/Expense (verified 19 Jul 2026)

Migrations `0003`/`0004` complete the financial core. Live-verified end to end in one flow: PO `PO-2026-0001` with an `Idempotency-Key` (replay returns the same PO, no double-create) → attributed approval → `MRN-2026-0001` stock-in → `ISS-2026-0001` issue with an on-hand guard (over-issue rejected) → RA bill `RA-2026-0001` computing retention ₹50,000, CGST ₹85,500 + SGST ₹85,500 on ₹9,50,000 taxable → receipt marks it PAID → vendor disbursement withholding TDS ₹9,408 @2% → ₹1.2L expense (over the ₹50k threshold) approved by Owner with an attributed, reversible trail → **trial balance Dr ₹28,82,400 = Cr ₹28,82,400, balanced: true** → **`/projects/:id/rollup` returns live numbers: costPerSqFt 11.2** → BOQ committed-vs-estimated variance. Suite: **25/25 tests** (tax engine, ledger invariant with atomic rollback, RLS, offline idempotency, geofence). CI workflow included (`.github/workflows/ci.yml`) — typecheck, migrate, full tests, dependency audit on every push.

## Putting this on GitHub

1. Create a free account at github.com, then **New repository** → name it `construction-erp`, set it **Private**, don't add a README (this repo has one). 
2. Easiest (no terminal): on the empty repo page click **"uploading an existing file"**, drag in everything from the unzipped folder, and Commit. 
3. Or with git on your computer, from inside the unzipped folder:
   ```bash
   git init && git add -A && git commit -m "Phases 0-5 backend"
   git branch -M main
   git remote add origin https://github.com/<your-username>/construction-erp.git
   git push -u origin main
   ```
4. Pushing to GitHub automatically runs the CI on every change, and lets Claude Code (web or the mobile app) open the repo directly to build the remaining UI phases.

## Phase 6 slice — Web dashboard (verified 19 Jul 2026)

`apps/web` is a Next.js 15 app wired to the live API: sign-in / new-company registration, the five-page shell from the validated prototype (bitumen sidebar, amber signature, mono numerals), and live pages — **Projects** renders the sketch's portfolio rollup table from `/reports/portfolio` with the ₹/sqft tag per row, project detail shows the full rollup, **Orders** lists POs with totals and status, **Stock** shows the per-site ledger with low-stock alerts, **Accounts** renders the trial balance with a live *Books balanced* pill plus GST/RA invoices with retention, and **Expense** lists expenses with the attributed approver and a working Approve button that surfaces the Owner-threshold rule straight from the API.

Run it (API in one terminal, web in another):

```bash
npm run dev            # api :4000
npm run dev -w @erp/web  # web :3000  (set NEXT_PUBLIC_API_URL if api isn't on localhost:4000)
```

Verified in the sandbox: production `next build` passes (8 routes, ~103 kB first load); `/` 307-redirects to `/login`; `/login`, `/projects`, `/accounts` serve 200 with the brand markup; API suite still 25/25. Not verifiable without a browser: the interactive flows (they're plain fetches against endpoints already smoke-tested). Remaining for Claude Code: field UI (daily logs, clock-in, inspections), PO/invoice creation forms, client-portal pages for the CLIENT role (scoping is already enforced server-side), shadcn/ui polish, Capacitor + Tauri wraps.

## Planning & scheduling (verified 25 Jul 2026)

Lives under Projects — the five-page navigation from the original sketch is unchanged. Three layers, each reading the one below:

1. **Schedule** — tasks with durations and finish-to-start dependencies (with lag, e.g. 14 days curing between pour and strike). A forward pass derives dates; a backward pass gives float and the critical path. Dependency cycles are rejected with a plain-language message rather than hanging. `POST /projects/:id/baseline` freezes the approved plan so slip is measurable afterwards.
2. **Look-ahead** — `GET /projects/:id/look-ahead?weeks=3` returns what is due in the window, who owns it, whether it is critical, and which unfinished predecessors are blocking it.
3. **Material forecast** — `GET /projects/:id/material-forecast?weeks=4` joins the schedule to BOQ quantities and the live stock ledger: required quantity, on hand, already on order, shortfall, the date it is needed, and the date it must be ordered by (working back through the material's lead time). Anything whose order-by date has passed is flagged urgent.

Calendar days, not working days — Indian sites commonly run six or seven. No resource levelling, SS/FF/SF link types, or Gantt drag-and-drop in v1; the UI for all of this is still to be built (see LAUNCH-CHECKLIST).
