import type { NextFunction, Request, Response } from "express";
import { AppError } from "@erp/shared";

// In-memory limiter for the foundation slice; swap to Redis
// (rate-limiter-flexible) when the API scales horizontally. NFR-SEC-02.
const hits = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(max: number, windowMs: number) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      return next(new AppError(429, "RATE_LIMITED", "Too many attempts — try again later"));
    }
    next();
  };
}
