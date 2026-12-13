// Runs every migration in packages/db/migrations, in order.
// Works on Windows, macOS and Linux — no psql binary needed.
//   npm run db:migrate
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "packages", "db", "migrations");

const adminUrl = process.env.DATABASE_ADMIN_URL;
if (!adminUrl) {
  console.error(
    "\nDATABASE_ADMIN_URL is not set.\n" +
    "Copy .env.example to .env and put your PostgreSQL password in it, e.g.\n" +
    "  DATABASE_ADMIN_URL=postgresql://postgres:YOURPASSWORD@localhost:5432/erp\n"
  );
  process.exit(1);
}

const target = new URL(adminUrl);
const dbName = target.pathname.replace(/^\//, "") || "erp";

async function connect(urlString) {
  const c = new pg.Client({ connectionString: urlString });
  await c.connect();
  return c;
}

// 1. Make sure the database exists. Managed hosts (Neon, DigitalOcean...) already
//    give you one, so try connecting to it directly first and only fall back to
//    creating it (local PostgreSQL case).
let direct;
try {
  direct = await connect(adminUrl);
  await direct.end();
} catch (err) {
  if (err.code !== "3D000") {
    console.error(
      `\nCould not reach PostgreSQL at ${target.host}.\n` +
      "Check that PostgreSQL is installed and running, and that the password is correct.\n" +
      `(${err.message})\n`
    );
    process.exit(1);
  }
  const maintenanceUrl = new URL(adminUrl);
  maintenanceUrl.pathname = "/postgres";
  const admin = await connect(maintenanceUrl.toString());
  await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  console.log(`Created database "${dbName}".`);
  await admin.end();
}

// 1b. Hosted databases (Neon etc.) reject the weak development password ("app")
//     that migration 0001 would use. If APP_USER_PASSWORD is set, create or update
//     the restricted app_user role FIRST with that password; migration 0001 only
//     creates the role when it does not exist, so it will then skip that step.
if (process.env.APP_USER_PASSWORD) {
  const pw = process.env.APP_USER_PASSWORD.replace(/'/g, "''");
  const c = await connect(adminUrl);
  const { rowCount } = await c.query("SELECT 1 FROM pg_roles WHERE rolname = 'app_user'");
  // On re-runs only refresh the password: hosted admins (Neon) are not superusers,
  // and Postgres refuses NOSUPERUSER/NOBYPASSRLS in ALTER ROLE from a non-superuser.
  // The role was created without those powers, and a non-superuser cannot grant them.
  await c.query(
    rowCount
      ? `ALTER ROLE app_user LOGIN PASSWORD '${pw}'`
      : `CREATE ROLE app_user LOGIN PASSWORD '${pw}' NOSUPERUSER NOBYPASSRLS`
  );
  await c.end();
  console.log("app_user role ready (password from APP_USER_PASSWORD).");
}

// 2. Apply each migration once, in filename order.
const db = await connect(adminUrl);
await db.query(`
  CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const done = new Set(
  (await db.query("SELECT name FROM _migrations")).rows.map((r) => r.name)
);

let applied = 0;
for (const file of files) {
  if (done.has(file)) {
    console.log(`- ${file} (already applied)`);
    continue;
  }
  process.stdout.write(`- ${file} ... `);
  try {
    await db.query("BEGIN");
    await db.query(fs.readFileSync(path.join(dir, file), "utf8"));
    await db.query("INSERT INTO _migrations (name) VALUES ($1)", [file]);
    await db.query("COMMIT");
    applied++;
    console.log("done");
  } catch (err) {
    await db.query("ROLLBACK");
    console.log("FAILED");
    console.error(`\n${file} could not be applied:\n${err.message}\n`);
    await db.end();
    process.exit(1);
  }
}

await db.end();
console.log(
  applied
    ? `\n${applied} migration${applied > 1 ? "s" : ""} applied. Database is ready.`
    : "\nDatabase was already up to date."
);