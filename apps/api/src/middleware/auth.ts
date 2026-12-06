import type { NextFunction, Request, Response } from "express";
import { AppError, type Role } from "@erp/shared";
import { verifyAccessToken } from "../lib/tokens.js";

export interface AuthContext {
  userId: string;
  orgId: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return next(new AppError(401, "UNAUTHORIZED", "Missing bearer token"));
  }
  try {
    const claims = await verifyAccessToken(header.slice(7));
    req.auth = { userId: claims.sub, orgId: claims.orgId, role: claims.role as Role };
    next();
  } catch {
    next(new AppError(401, "UNAUTHORIZED", "Invalid or expired token"));
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(new AppError(401, "UNAUTHORIZED", "Not authenticated"));
    if (!roles.includes(req.auth.role)) {
      return next(new AppError(403, "FORBIDDEN", "Insufficient role for this action"));
    }
    next();
  };
}
