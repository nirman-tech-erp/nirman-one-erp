// Pre-flight check — uses ONLY Node built-ins, so it runs before `npm install`.
//   npm run doctor        (or)   node scripts/check-prereqs.mjs
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0, warnings = 0;
const ok = (m) => console.log(`  [ OK ] ${m}`);
const warn = (m, fix) => { warnings++; console.log(`  [WARN] ${m}${fix ? `\n         -> ${fix}` : ""}`); };
const fail = (m, fix) => { failures++; console.log(`  [FAIL] ${m}${fix ? `\n         -> ${fix}` : ""}`); };
const run = (cmd) => { try { return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } };
const portOpen = (port, host = "127.0.0.1") => new Promise((res) => {
  const s = net.createConnection({ port, host, timeout: 1500 });
  s.on("connect", () => { s.destroy(); res(true); });
  s.on("error", () => res(false));
  s.on("timeout", () => { s.destroy(); res(false); });
});

console.log("\nNirman One — local pre-flight check\n");

// 1. Node
const major = Number(process.versions.node.split(".")[0]);
major >= 22 ? ok(`Node.js ${process.versions.node}`)
  : fail(`Node.js ${process.versions.node} is too old (need 22+)`, "Install the LTS from https://nodejs.org");

// 2. npm
const npmV = run("npm -v");
npmV ? ok(`npm ${npmV}`) : fail("npm not found", "Reinstall Node.js, then open a NEW terminal window");

// 3. Git (needed only for GitHub pushes)
const gitV = run("git --version");
gitV ? ok(gitV) : warn("Git not installed (only needed to push to GitHub)", "https://git-scm.com/downloads");

// 4. Dependencies
fs.existsSync(path.join(root, "node_modules", "tsx"))
  ? ok("npm dependencies installed")
  : fail("Dependencies not installed", "Run:  npm install");

// 5. .env
const envPath = path.join(root, ".env");
if (!fs.existsSync(envPath)) {
  fail(".env file missing", "Run:  copy .env.example .env   (Windows)   or   cp .env.example .env");
} else {
  const env = Object.fromEntries(fs.readFileSync(envPath, "utf8").split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
  ok(".env file present");
  if (!env.DATABASE_ADMIN_URL || env.DATABASE_ADMIN_URL.includes("YOURPASSWORD"))
    fail("DATABASE_ADMIN_URL still contains YOURPASSWORD", "Open .env and put your PostgreSQL password in");
  else ok("DATABASE_ADMIN_URL set");
  env.DATABASE_URL ? ok("DATABASE_URL set") : fail("DATABASE_URL missing");
  (env.JWT_SECRET ?? "").length >= 32 ? ok("JWT_SECRET is 32+ characters") : fail("JWT_SECRET shorter than 32 characters");
  if ((env.JWT_SECRET ?? "").startsWith("change-me")) warn("JWT_SECRET is the placeholder value", "Fine locally; change before any real deployment");
}

// 6. PostgreSQL
(await portOpen(5432)) ? ok("PostgreSQL is listening on port 5432")
  : fail("Nothing is listening on port 5432", "Install PostgreSQL 16 and make sure its service is running (Services -> postgresql-x64-16)");

// 7. Ports for the app
for (const [p, who] of [[4000, "API"], [3000, "web app"]])
  (await portOpen(p)) ? warn(`Port ${p} is already in use (${who} may already be running)`) : ok(`Port ${p} is free for the ${who}`);

console.log(`\n${failures ? "NOT READY" : "READY"} — ${failures} problem(s), ${warnings} warning(s).\n`);
if (!failures) console.log("Next:  npm run db:migrate   (first time only)   then   npm run dev   +   npm run dev -w @erp/web\n");
process.exit(failures ? 1 : 0);
