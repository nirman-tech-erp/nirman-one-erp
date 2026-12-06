import { SignJWT, jwtVerify } from "jose";
import crypto from "node:crypto";

const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
export const REFRESH_TTL_DAYS = 30;

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be set (>=32 chars)");
  return new TextEncoder().encode(s);
}

export interface AccessClaims {
  sub: string; // userId
  orgId: string;
  role: string;
}

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  return new SignJWT({ orgId: claims.orgId, role: claims.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SEC}s`)
    .sign(secret());
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  const { payload } = await jwtVerify(token, secret());
  if (!payload.sub || typeof payload.orgId !== "string" || typeof payload.role !== "string") {
    throw new Error("malformed token");
  }
  return { sub: payload.sub, orgId: payload.orgId, role: payload.role };
}

/** Opaque refresh token: random 384-bit value; only its SHA-256 is stored. */
export function newRefreshToken(): { token: string; hash: string; expiresAt: Date } {
  const token = crypto.randomBytes(48).toString("base64url");
  return {
    token,
    hash: hashRefreshToken(token),
    expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 3600 * 1000),
  };
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
