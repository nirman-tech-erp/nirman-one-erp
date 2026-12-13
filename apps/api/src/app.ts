import express from "express";
import cookieParser from "cookie-parser";
import { authRouter } from "./routes/auth.js";
import { projectsRouter } from "./routes/projects.js";
import { fieldRouter } from "./routes/field.js";
import { leadsRouter } from "./routes/leads.js";
import { purchaseRouter } from "./routes/purchase.js";
import { accountsRouter } from "./routes/accounts.js";
import { reportsRouter } from "./routes/reports.js";
import { planningRouter } from "./routes/planning.js";
import { teamRouter } from "./routes/team.js";
import { siteRouter } from "./routes/site.js";
import { errorHandler } from "./middleware/error.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Behind Render's load balancer and the Next.js proxy: number of proxy hops (0 locally).
  app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 0));

  /**
   * The web app runs on :3000 and this API on :4000 — different origins,
   * so browsers require CORS headers or every request fails as
   * "Failed to fetch". Localhost and private-network addresses are
   * allowed so a phone on the same WiFi can reach it during testing;
   * set WEB_ORIGIN in production to pin it to your real domain.
   */
  const configured = process.env.WEB_ORIGIN;
  const allowed = (origin: string) => {
    if (configured) return origin === configured;
    return /^https?:\/\/(localhost|127\.0\.0\.1|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(origin);
  };

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type,Authorization,Idempotency-Key",
      );
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/api/v1/health", (_req, res) => {
    res.json({ ok: true, ts: new Date().toISOString() });
  });
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/projects", projectsRouter);
  app.use("/api/v1/leads", leadsRouter);
  app.use("/api/v1/reports", reportsRouter);
  app.use("/api/v1", teamRouter);
  app.use("/api/v1", planningRouter);
  app.use("/api/v1", purchaseRouter);
  app.use("/api/v1", accountsRouter);
  app.use("/api/v1", fieldRouter);
  app.use("/api/v1", siteRouter);

  app.use((_req, res) => {
    res.status(404).json({ code: "NOT_FOUND", message: "Route not found" });
  });
  app.use(errorHandler);
  return app;
}
