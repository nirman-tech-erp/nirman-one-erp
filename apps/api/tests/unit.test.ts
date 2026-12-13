import { beforeAll, describe, expect, it } from "vitest";
import {
  formatRef,
  LoginSchema,
  RegisterOrgSchema,
  CreateProjectSchema,
} from "@erp/shared";
import {
  hashRefreshToken,
  newRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from "../src/lib/tokens.js";
import { hashPassword, verifyPassword } from "../src/lib/password.js";

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
});

describe("access tokens", () => {
  it("round-trips claims", async () => {
    const t = await signAccessToken({ sub: "u1", orgId: "o1", role: "OWNER_ADMIN" });
    const claims = await verifyAccessToken(t);
    expect(claims).toEqual({ sub: "u1", orgId: "o1", role: "OWNER_ADMIN" });
  });

  it("rejects tampered tokens", async () => {
    const t = await signAccessToken({ sub: "u1", orgId: "o1", role: "SITE_ENGINEER" });
    await expect(verifyAccessToken(t.slice(0, -3) + "abc")).rejects.toThrow();
  });
});

describe("refresh tokens", () => {
  it("generates unique opaque tokens with 30-day expiry and stable hashing", () => {
    const a = newRefreshToken();
    const b = newRefreshToken();
    expect(a.token).not.toEqual(b.token);
    expect(a.hash).toEqual(hashRefreshToken(a.token));
    const days = (a.expiresAt.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });
});

describe("passwords (argon2id)", () => {
  it("hashes and verifies; rejects wrong password", async () => {
    const h = await hashPassword("correct horse battery staple");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(h, "wrong")).toBe(false);
  });
});

describe("reference numbers (FR-API-05)", () => {
  it("formats human-readable sequential refs", () => {
    expect(formatRef("PO", 2026, 1)).toBe("PO-2026-0001");
    expect(formatRef("RA", 2026, 412)).toBe("RA-2026-0412");
  });
});

describe("validation schemas", () => {
  it("rejects short passwords at registration", () => {
    const r = RegisterOrgSchema.safeParse({
      orgName: "Acme", name: "Priya", email: "p@acme.in", password: "short",
    });
    expect(r.success).toBe(false);
  });
  it("lowercases emails on login", () => {
    const r = LoginSchema.parse({ email: "Priya@ACME.in", password: "x" });
    expect(r.email).toBe("priya@acme.in");
  });
  it("requires positive built area on projects (₹/sqft depends on it)", () => {
    expect(CreateProjectSchema.safeParse({ name: "Tower B", builtAreaSqFt: 0 }).success).toBe(false);
    expect(CreateProjectSchema.safeParse({ name: "Tower B", builtAreaSqFt: 42000 }).success).toBe(true);
  });
});
