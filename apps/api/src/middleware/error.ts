import type { NextFunction, Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { ZodError } from "zod";
import { AppError } from "@erp/shared";

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.status).json({
      code: err.code,
      message: err.message,
      ...(err.fields ? { fields: err.fields } : {}),
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) fields[issue.path.join(".")] = issue.message;
    res.status(400).json({ code: "VALIDATION", message: "Invalid input", fields });
    return;
  }
  /**
   * Unexpected failures get a short reference. The full error always goes
   * to the server log against that reference; the response only repeats
   * the detail outside production, so a live deployment never leaks
   * database or stack information to a caller, while a developer sees
   * the actual cause instead of a uniform "Something went wrong".
   */
  const ref = randomBytes(3).toString("hex");
  const detail = err instanceof Error ? err.message : String(err);
  console.error(`[${ref}] ${req.method} ${req.originalUrl} —`, err);
  res.status(500).json({
    code: "INTERNAL",
    message:
      process.env.NODE_ENV === "production"
        ? `Something went wrong (ref ${ref})`
        : `${detail} (ref ${ref})`,
    ref,
  });
}
