import { randomBytes, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { getAllowedOrigin } from "@/lib/env";
import { safeRedirectPath } from "@/lib/security";
import {
  createSessionForUser,
  recordAuthEvent,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/server/auth";
import {
  discoverOidcMetadata,
  isAllowedSsoDomain,
  loadOidcConfig,
  OIDC_TX_COOKIE_NAME,
  readCookieValue,
  verifyIdTokenJwt,
  verifyOidcTxCookie,
  type JwkKey,
} from "@/server/auth/oidc";
import { hashPassword } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";

export const dynamic = "force-dynamic";

function failRedirect(origin: string, code: string) {
  const response = NextResponse.redirect(new URL(`/login?ssoError=${encodeURIComponent(code)}`, origin));
  response.cookies.set(OIDC_TX_COOKIE_NAME, "", { path: "/", maxAge: 0 });
  return response;
}

function constantEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = getAllowedOrigin() || url.origin;

  const errorParam = url.searchParams.get("error");
  if (errorParam) {
    return failRedirect(origin, "idp_denied");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const tx = verifyOidcTxCookie(readCookieValue(request, OIDC_TX_COOKIE_NAME));
  if (!code || !state || !tx || !constantEqual(state, tx.state)) {
    return failRedirect(origin, "invalid_state");
  }

  const config = await loadOidcConfig();
  if (!config) {
    return failRedirect(origin, "sso_disabled");
  }

  try {
    const metadata = await discoverOidcMetadata(config.issuerUrl);
    const tokenParams = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: `${origin}/api/auth/oidc/callback`,
      client_id: config.clientId,
      code_verifier: tx.codeVerifier,
    });
    if (config.clientSecret) {
      tokenParams.set("client_secret", config.clientSecret);
    }

    const tokenRes = await fetch(metadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: tokenParams.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) {
      return failRedirect(origin, "token_exchange_failed");
    }
    const tokenJson = (await tokenRes.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      return failRedirect(origin, "missing_id_token");
    }

    const jwksRes = await fetch(metadata.jwks_uri, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json" },
    });
    if (!jwksRes.ok) {
      return failRedirect(origin, "jwks_failed");
    }
    const jwksJson = (await jwksRes.json()) as { keys?: JwkKey[] };

    const verified = verifyIdTokenJwt(tokenJson.id_token, {
      issuer: metadata.issuer,
      clientId: config.clientId,
      expectedNonce: tx.nonce,
      jwks: jwksJson.keys ?? [],
    });

    if (!isAllowedSsoDomain(verified.email, config.allowedDomains)) {
      await recordAuthEvent("LOGIN_SSO_FAILED", null, verified.email);
      return failRedirect(origin, "domain_not_allowed");
    }

    const prisma = getPrismaClient();
    let user = await prisma.user.findFirst({
      where: { email: { equals: verified.email, mode: "insensitive" } },
    });

    if (!user) {
      if (!config.autoProvision) {
        await recordAuthEvent("LOGIN_SSO_FAILED", null, verified.email);
        return failRedirect(origin, "account_not_found");
      }
      const baseUsername = (verified.email.split("@")[0] ?? "user")
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, "")
        .slice(0, 50) || "user";
      const usernameExists = await prisma.user.findFirst({
        where: { username: { equals: baseUsername, mode: "insensitive" } },
        select: { id: true },
      });
      const username = usernameExists
        ? `${baseUsername}-${randomBytes(2).toString("hex")}`
        : baseUsername;
      user = await prisma.user.create({
        data: {
          username,
          email: verified.email,
          name: verified.name,
          passwordHash: hashPassword(randomBytes(32).toString("base64url")),
          role: "VIEWER",
          isActive: true,
        },
      });
      await recordAuthEvent("SSO_USER_PROVISIONED", user.id, user.username);
    } else if (!user.isActive) {
      await recordAuthEvent("LOGIN_SSO_FAILED", user.id, user.username);
      return failRedirect(origin, "account_disabled");
    }

    const ipAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const sessionCookie = await createSessionForUser(user, {
      ipAddress,
      userAgent: request.headers.get("user-agent"),
      authMethod: "OIDC",
    });
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await recordAuthEvent("LOGIN_SSO", user.id, user.username);

    const response = NextResponse.redirect(new URL(safeRedirectPath(tx.redirectTo), origin));
    response.cookies.set(SESSION_COOKIE_NAME, sessionCookie, sessionCookieOptions());
    response.cookies.set(OIDC_TX_COOKIE_NAME, "", { path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    console.error("OIDC callback failed", error);
    return failRedirect(origin, "verification_failed");
  }
}
