import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `npm run dev` starts this from apps/api, so a bare dotenv import would
 * only look for apps/api/.env and silently miss the .env at the repo root
 * where everything else expects it. Load the app-local file first (so a
 * per-app override still wins), then the root one as the fallback.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env") });
config({ path: path.resolve(here, "../../../.env") });

const missing = ["DATABASE_URL", "JWT_SECRET"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(
    `\nMissing required setting${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}\n\n` +
    "Copy .env.example to .env in the project root and fill it in:\n" +
    "    copy .env.example .env      (Windows)\n" +
    "    cp .env.example .env        (macOS / Linux)\n",
  );
  process.exit(1);
}
if ((process.env.JWT_SECRET ?? "").length < 32) {
  console.error("\nJWT_SECRET must be at least 32 characters. Edit .env and restart.\n");
  process.exit(1);
}

const { createApp } = await import("./app.js");
const port = Number(process.env.PORT ?? 4000);

createApp().listen(port, () => {
  console.log(`api listening on :${port}`);
});
