# Prerequisites — running Nirman One locally

## What this project is
TypeScript monorepo (npm workspaces): **Express API** (`apps/api`, port 4000) + **Next.js 15 web app** (`apps/web`, port 3000, proxies `/api/*` to the API) + shared packages (`packages/shared` Zod schemas, `packages/db` pg client + SQL migrations). Database is **PostgreSQL 16 with row-level security**. `docs/prototype/nirman-pocket-demo.html` is a standalone mobile prototype (no dependencies — just double-click it).

## What you must install on your machine

| # | Requirement | Version | Required? | Why |
|---|-------------|---------|-----------|-----|
| 1 | Node.js | 22 LTS or newer (npm 10+ comes with it) | **Yes** | Runs API, web app, migrations, scripts |
| 2 | PostgreSQL | 16 (native install, port 5432) | **Yes** | All data; RLS tenant isolation depends on it |
| 3 | Command Prompt (`cmd`) | — | Windows: yes | PowerShell often blocks npm scripts |
| 4 | Git | any recent | For GitHub only | Push the code |
| 5 | A GitHub account | — | For GitHub only | Hosting the repo + CI |
| 6 | Browser | Chrome / Edge / Firefox | Yes | Use the app |
| – | Docker | — | **No** | Optional; `docker-compose.yml` exists but native Postgres is the supported path |
| – | Redis | — | **No** | Nothing in the code uses it yet |

## What you must configure
1. `.env` (copy of `.env.example`) — put your PostgreSQL `postgres` password into `DATABASE_ADMIN_URL`.
2. Leave `DATABASE_URL` (`app_user:app`) alone — migration `0001` creates that restricted role.
3. `JWT_SECRET` ≥ 32 characters (placeholder is long enough for local use).

## Order of operations
```
npm run doctor        # pre-flight check (works before npm install)
npm install
npm run db:migrate    # creates DB "erp" + applies 6 migrations
npm run dev           # window 1: API  -> "api listening on :4000"
npm run dev -w @erp/web   # window 2: web -> http://localhost:3000
node scripts/seed-my-company.mjs you@email.com yourpassword   # optional sample data
npm test              # needs DB migrated; 51 tests
```
Windows shortcut: `setup-windows.bat` once, then `start-windows.bat`.

## Findings from analysing the files you sent
- **Everything needed to run is in the repo**; nothing is missing except the two installs above and your `.env`.
- The handoff PDF says **Prisma**, but the code uses plain `pg` + hand-written SQL migrations. `packages/db/prisma/schema.prisma` is not used at runtime — treat the SQL files as the source of truth (or delete the schema file to avoid confusion).
- The handoff mentions **react-hook-form**; it is **not installed** and the web app does not use `@erp/shared` yet. Add when you build the CRUD forms.
- `apps/api/old-index.ts` had a hard-coded sandbox path (`/home/claude/...`) — **removed** in this copy.
- The `app_user` password is hard-coded as `app` in migration `0001`. Fine locally; **must be changed for any hosted database**.
- CORS allows any private-network address when `WEB_ORIGIN` is unset — set `WEB_ORIGIN` in production.
- S3 uploads are a dev stub; selfies/photos have no real storage yet.
- Access token is kept in `localStorage` (XSS-exposed); refresh token is an httpOnly cookie. Worth including in the security review.
- Docs mention "51 tests" and "6 migrations"; `README.md` still says "Phase 2 slice" — slightly stale.
- Not verifiable here: I could not install packages or run Postgres in my sandbox, so tests/build were **not** executed by me. Run `npm run doctor`, then `npm test` on your PC.
