// Production entrypoint for single-service hosts (e.g. Render free tier).
// Runs the API privately on :4000 and the Next.js web app on $PORT; the web
// app proxies /api/* to the API, so the browser only talks to one origin.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webPort = process.env.PORT ?? "3000";
const children = [];

function start(name, cmd, args, opts) {
  const c = spawn(cmd, args, { stdio: "inherit", shell: true, ...opts });
  c.on("exit", (code) => {
    console.error(`[${name}] exited with code ${code} — shutting down`);
    children.forEach((x) => x.kill());
    process.exit(code ?? 1);
  });
  children.push(c);
}

start("api", "npx", ["tsx", "apps/api/src/index.ts"], {
  cwd: root,
  env: { ...process.env, PORT: "4000", NODE_ENV: "production" },
});
start("web", "npx", ["next", "start", "-p", webPort], {
  cwd: path.join(root, "apps", "web"),
  env: { ...process.env, NODE_ENV: "production" },
});
process.on("SIGTERM", () => { children.forEach((c) => c.kill()); process.exit(0); });
