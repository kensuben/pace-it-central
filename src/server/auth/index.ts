import type { UserRole } from "@/generated/prisma/client";
import { hashSessionToken } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import { hasRole } from "./rbac";
import {
  createSessionToken,
  readSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionCookie,
} from "./sessionCookie";

export { canAccess, hasRole, isAdminOnlyPath } from "./rbac";
export * from "./sessionCookie";

export interface SessionUser {
  id: string;
  username: string;
  email: string;
  name: string;
  role: UserRole;
  totpEnabled?: boolean;
  /** Privileged account signed in with a password only: nothing but 2FA setup is allowed. */
  mustEnableTotp?: boolean;
}

export interface SessionMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
  authMethod?: "PASSWORD" | "OIDC";
}

/** SSO sessions rely on the identity provider for MFA. "false" is the break-glass switch. */
export function requiresTotpSetup(user: { role: UserRole; totpEnabled: boolean }, authMethod: string): boolean {
  if (process.env.REQUIRE_PRIVILEGED_2FA?.trim().toLowerCase() === "false") return false;
  return (user.role === "ADMIN" || user.role === "SOC_ANALYST") && !user.totpEnabled && authMethod !== "OIDC";
}

/** Persists the token hash and returns the signed cookie value. */
export async function createSessionForUser(user: { id: string }, meta: SessionMeta = {}): Promise<string> {
  const token = createSessionToken();
  const cookie = signSessionToken(token); // Fails before writing if JWT_SECRET is missing.
  await getPrismaClient().userSession.create({
    data: {
      userId: user.id,
      tokenHash: hashSessionToken(token),
      ipAddress: meta.ipAddress?.slice(0, 64) ?? null,
      userAgent: meta.userAgent?.slice(0, 256) ?? null,
      authMethod: meta.authMethod ?? "PASSWORD",
      expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
    },
  });
  return cookie;
}

async function currentCookie(request?: Request): Promise<string | null> {
  if (request) return readSessionCookie(request);
  const { cookies } = await import("next/headers");
  return (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? null;
}

/** Null unless the cookie is signed, unrevoked, unexpired and the user is active. */
export async function getSessionUser(request?: Request): Promise<SessionUser | null> {
  const token = verifySessionCookie(await currentCookie(request));
  if (!token) return null;
  const session = await getPrismaClient().userSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
    return null;
  }
  const { id, username, email, name, role, totpEnabled } = session.user;
  const mustEnableTotp = requiresTotpSetup(session.user, session.authMethod);
  return { id, username, email, name, role, totpEnabled, ...(mustEnableTotp ? { mustEnableTotp } : {}) };
}

export async function revokeSession(request: Request): Promise<void> {
  const token = verifySessionCookie(readSessionCookie(request));
  if (!token) return;
  await getPrismaClient().userSession.updateMany({
    where: { tokenHash: hashSessionToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function requireAuth(request?: Request): Promise<SessionUser> {
  const user = await getSessionUser(request);
  if (!user) throw new AppError("UNAUTHENTICATED", "Authentication is required.", 401);
  return user;
}

export async function requireRole(allowedRoles: readonly UserRole[], request?: Request): Promise<SessionUser> {
  const user = await requireAuth(request);
  if (!hasRole(user.role, allowedRoles)) {
    throw new AppError("FORBIDDEN", "You do not have permission to perform this action.", 403);
  }
  return user;
}

/** Best-effort audit entry for authentication events. */
export async function recordAuthEvent(action: string, userId: string | null, actorId: string): Promise<void> {
  try {
    await getPrismaClient().auditLog.create({
      data: {
        actorId: actorId.slice(0, 128),
        actorUserId: userId,
        action,
        entityType: "User",
        entityId: userId ?? "unknown",
      },
    });
  } catch (error) {
    console.error("Could not write authentication audit log", error);
  }
}
