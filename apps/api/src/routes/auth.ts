import { Router } from "express";
import {
  AppError,
  LoginSchema,
  RegisterOrgSchema,
} from "@erp/shared";
import { newId, withGlobal, withTenant, withUser } from "@erp/db";
import { hashPassword, verifyPassword } from "../lib/password.js";
import {
  hashRefreshToken,
  newRefreshToken,
  signAccessToken,
} from "../lib/tokens.js";
import { rateLimit } from "../middleware/rateLimit.js";

export const authRouter = Router();
authRouter.use(rateLimit(20, 5 * 60 * 1000));

const RT_COOKIE = "rt";
const cookieOpts = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/api/v1/auth",
  maxAge: 30 * 24 * 3600 * 1000,
};

async function issuePair(userId: string, orgId: string, role: string) {
  const access = await signAccessToken({ sub: userId, orgId, role });
  const rt = newRefreshToken();
  await withGlobal(async (c) => {
    await c.query(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, org_id, expires_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [newId(), userId, rt.hash, orgId, rt.expiresAt],
    );
  });
  return { access, refresh: rt.token };
}

async function audit(orgId: string, userId: string | null, action: string, meta?: object) {
  await withTenant(orgId, (c) =>
    c.query(
      `INSERT INTO audit_logs (id, org_id, user_id, action, meta) VALUES ($1,$2,$3,$4,$5)`,
      [newId(), orgId, userId, action, meta ? JSON.stringify(meta) : null],
    ),
  );
}

/** POST /register-org — bootstrap a tenant with its Owner/Admin. */
authRouter.post("/register-org", async (req, res, next) => {
  try {
    const input = RegisterOrgSchema.parse(req.body);
    const orgId = newId();
    const userId = newId();
    const pwHash = await hashPassword(input.password);

    await withGlobal(async (c) => {
      const existing = await c.query("SELECT 1 FROM users WHERE email = $1", [input.email]);
      if (existing.rowCount) throw new AppError(409, "EMAIL_EXISTS", "Email already registered");
      await c.query("INSERT INTO organizations (id, name) VALUES ($1,$2)", [orgId, input.orgName]);
      await c.query(
        "INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4)",
        [userId, input.email, input.name, pwHash],
      );
    });
    await withTenant(orgId, (c) =>
      c.query(
        "INSERT INTO memberships (id, org_id, user_id, role) VALUES ($1,$2,$3,'OWNER_ADMIN')",
        [newId(), orgId, userId],
      ),
    );
    await audit(orgId, userId, "auth.register_org");

    const pair = await issuePair(userId, orgId, "OWNER_ADMIN");
    res
      .cookie(RT_COOKIE, pair.refresh, cookieOpts)
      .status(201)
      .json({ accessToken: pair.access, orgId, userId, role: "OWNER_ADMIN" });
  } catch (err) {
    next(err);
  }
});

/** POST /login — email+password; orgId required only when user belongs to several. */
authRouter.post("/login", async (req, res, next) => {
  try {
    const input = LoginSchema.parse(req.body);
    const user = await withGlobal(async (c) => {
      const r = await c.query(
        "SELECT id, password_hash FROM users WHERE email = $1",
        [input.email],
      );
      return r.rows[0] as { id: string; password_hash: string | null } | undefined;
    });
    const ok = user?.password_hash
      ? await verifyPassword(user.password_hash, input.password)
      : false;
    if (!user || !ok) throw new AppError(401, "INVALID_CREDENTIALS", "Wrong email or password");

    // Membership rows are RLS-protected; the self_membership_read
    // policy lets a user read exactly their own rows at login.
    const memberships = await withUser(user.id, async (c) => {
      const r = await c.query(
        `SELECT m.org_id AS "orgId", m.role, o.name AS "orgName"
           FROM memberships m JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = $1 AND m.active`,
        [user.id],
      );
      return r.rows as Array<{ orgId: string; role: string; orgName: string }>;
    });
    if (!memberships.length) throw new AppError(403, "FORBIDDEN", "No active organization membership");

    let chosen = memberships[0];
    if (input.orgId) {
      const found = memberships.find((m) => m.orgId === input.orgId);
      if (!found) throw new AppError(403, "FORBIDDEN", "Not a member of that organization");
      chosen = found;
    } else if (memberships.length > 1) {
      throw new AppError(409, "ORG_SELECTION_REQUIRED", "Choose an organization", undefined, {
        orgs: memberships.map((m) => ({ orgId: m.orgId, orgName: m.orgName, role: m.role })),
      });
    }

    await audit(chosen.orgId, user.id, "auth.login");
    const pair = await issuePair(user.id, chosen.orgId, chosen.role);
    res
      .cookie(RT_COOKIE, pair.refresh, cookieOpts)
      .json({ accessToken: pair.access, orgId: chosen.orgId, role: chosen.role });
  } catch (err) {
    next(err);
  }
});

/** POST /refresh — rotate; reuse of a revoked token revokes the whole family. */
authRouter.post("/refresh", async (req, res, next) => {
  try {
    const presented: string | undefined = req.cookies?.[RT_COOKIE] ?? req.body?.refreshToken;
    if (!presented) throw new AppError(401, "UNAUTHORIZED", "Missing refresh token");
    const presentedHash = hashRefreshToken(presented);

    const row = await withGlobal(async (c) => {
      const r = await c.query(
        `SELECT id, user_id AS "userId", org_id AS "orgId",
                expires_at AS "expiresAt", revoked_at AS "revokedAt"
           FROM refresh_tokens WHERE token_hash = $1`,
        [presentedHash],
      );
      return r.rows[0];
    });
    if (!row) throw new AppError(401, "UNAUTHORIZED", "Unknown refresh token");
    const roleRow = await withUser(row.userId, async (c) => {
      const r = await c.query(
        "SELECT role FROM memberships WHERE user_id = $1 AND org_id = $2 AND active",
        [row.userId, row.orgId],
      );
      return r.rows[0] as { role: string } | undefined;
    });
    if (!roleRow) throw new AppError(403, "FORBIDDEN", "Membership no longer active");
    row.role = roleRow.role;

    if (row.revokedAt) {
      // theft signal — kill every session for this user
      await withGlobal((c) =>
        c.query(
          "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
          [row.userId],
        ),
      );
      await audit(row.orgId, row.userId, "auth.refresh_reuse_detected");
      throw new AppError(401, "TOKEN_REUSED", "Session revoked — sign in again");
    }
    if (new Date(row.expiresAt) < new Date()) {
      throw new AppError(401, "UNAUTHORIZED", "Refresh token expired");
    }

    const fresh = newRefreshToken();
    const freshId = newId();
    await withGlobal(async (c) => {
      await c.query(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, org_id, expires_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [freshId, row.userId, fresh.hash, row.orgId, fresh.expiresAt],
      );
      await c.query(
        "UPDATE refresh_tokens SET revoked_at = now(), replaced_by_id = $2 WHERE id = $1",
        [row.id, freshId],
      );
    });
    const access = await signAccessToken({ sub: row.userId, orgId: row.orgId, role: row.role });
    res.cookie(RT_COOKIE, fresh.token, cookieOpts).json({ accessToken: access });
  } catch (err) {
    next(err);
  }
});

/** POST /logout — revoke the presented refresh token. */
authRouter.post("/logout", async (req, res, next) => {
  try {
    const presented: string | undefined = req.cookies?.[RT_COOKIE] ?? req.body?.refreshToken;
    if (presented) {
      await withGlobal((c) =>
        c.query("UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1", [
          hashRefreshToken(presented),
        ]),
      );
    }
    res.clearCookie(RT_COOKIE, { path: cookieOpts.path }).json({ ok: true });
  } catch (err) {
    next(err);
  }
});
