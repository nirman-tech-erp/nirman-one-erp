# Free deployment guide (GitHub + Neon + Render)

Stack: **GitHub** (code, CI, prototype site) · **Neon** (free Postgres) · **Render** (free web service running API + web app).
Not tested end-to-end by the author of this guide — follow it in order and use the troubleshooting table at the end.
Free tiers are fine for demos and a trial pilot, **not** for paying customers' real financial data.

## 0. Confirm the push worked
1. Open https://github.com/<you>/nirman-one-erp — you should see folders `apps`, `packages`, `docs`, `scripts`.
2. Confirm there is **no** `.env` file in the list.
3. Click the **Actions** tab. The **CI** run must turn green (typecheck, migrations, 51 tests). If red, open it and send me the error.

## 1. Publish the prototype (optional, 3 minutes)
Settings -> Pages -> Source: **GitHub Actions**. Then Actions -> "Publish prototype to GitHub Pages" -> Run workflow.
URL: `https://<you>.github.io/nirman-one-erp/` (free accounts generally need a public repo for Pages).

## 2. Create the free database on Neon
1. https://neon.com -> Sign up (GitHub login is fine; no card needed).
2. Create project: name `nirman-one`, newest Postgres version, region **Singapore** (closest to India).
3. On the project dashboard click **Connect**. Turn **Connection pooling OFF** (use the direct connection).
4. Copy the connection string. It looks like
   `postgresql://neondb_owner:XXXX@ep-something.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
   This is your **admin URL** (keep it secret).

## 3. Create a password for the app's restricted database user
Generate one on your PC (letters/numbers only, so no URL-encoding problems):
```
node -e "console.log(require('crypto').randomBytes(18).toString('hex'))"
```
Save it in a password manager. This is `APP_USER_PASSWORD`.

## 4. Store secrets in GitHub and run the migrations
1. Repo -> Settings -> Secrets and variables -> Actions -> **New repository secret**:
   - `PROD_DATABASE_ADMIN_URL` = the Neon admin URL from step 2
   - `PROD_APP_USER_PASSWORD` = the password from step 3
2. Actions tab -> **Migrate production database** -> Run workflow -> main.
3. Open the run. Success looks like: six migrations "done", then "app_user password updated".
   If it fails, read the message (see troubleshooting).

## 5. Build the app's database URL
Take the Neon admin URL and change the user and password:
`postgresql://app_user:<APP_USER_PASSWORD>@ep-something.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
(same host and database name as the admin URL). This is `DATABASE_URL`.

## 6. Deploy on Render
1. https://render.com -> Sign up with GitHub.
2. **New -> Blueprint** -> connect your `nirman-one-erp` repo -> it reads `render.yaml`.
3. When asked for values:
   - `DATABASE_URL` = the app_user URL from step 5
   - `WEB_ORIGIN` = `https://nirman-one.onrender.com` (if Render gives your service a different URL, fix this value afterwards under Environment)
4. Click **Apply**. The first build takes ~5–10 minutes. `JWT_SECRET` is generated automatically.
5. When status shows **Live**, open your URL. The first load after idle takes ~30–60 seconds (free tier sleeps).

## 7. Verify
1. `https://<your-url>/api/v1/health` should return a small JSON "ok".
2. Click **New company**, register (password 10+ chars). You land on the dashboard.
3. Optional sample data from your PC (Command Prompt, NO space before `&&`):
   ```
   set API_URL=https://nirman-one.onrender.com&& node scripts/seed-my-company.mjs you@email.com yourpassword
   ```
4. **Tenant-isolation test:** register a second company in a private window. It must see none of the first company's projects.

## 8. Day-to-day
- Change code -> `git push` -> CI runs -> Render redeploys automatically once CI passes.
- New migration file in `packages/db/migrations/` -> run the **Migrate production database** workflow (safe to re-run; applied files are skipped).
- Keep-awake (optional): UptimeRobot free monitor on `/api/v1/health` every 5 minutes.
- Backups: check Neon's restore/history window for the free plan and also export occasionally with `pg_dump` using the admin URL.

## 9. Known limits
- Photo/selfie/bill uploads are still a stub (no object storage yet).
- Render free has no India region (Singapore is closest); Neon region choice likewise.
- Free tiers may change terms; re-check Neon and Render pricing pages.
- Get an independent review of auth and row-level security before real customer data goes in.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Migrate workflow: `permission denied to create role` | Use the owner connection string (`neondb_owner`), not a read-only role |
| Migrate workflow: `password authentication failed` | Re-copy the admin URL into the secret; no spaces or quotes |
| Render build fails with `tsx`/`next` not found | Build command must be `npm install --include=dev && npm run build` (already in render.yaml) |
| Site loads but "Failed to fetch" / no data | `DATABASE_URL` wrong or migrations not run; check Render -> Logs |
| Login works then logs out immediately | `WEB_ORIGIN` must exactly match your https URL (no trailing slash) |
| Very slow first page | Free tier waking up; wait a minute |
| `permission denied for table` in logs | Run the migrate workflow again with `PROD_APP_USER_PASSWORD` set |
