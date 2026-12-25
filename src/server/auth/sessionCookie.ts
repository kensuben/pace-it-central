import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { getJwtSecret } from "@/lib/env";

export const SESSION_COOKIE_NAME = "pace_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

function signature(token: string): Buffer {
  return createHmac("sha256", getJwtSecret()).update(`pace-session:${token}`).digest();
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function signSessionToken(token: string): string {
  return `${token}.${signature(token).toString("base64url")}`;
}

/** Returns the opaque token if the cookie signature is valid, otherwise null. */
export function verifySessionCookie(value: string | null | undefined): string | null {
  const match = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!match) return null;
  const expected = signature(match[1]).toString("base64url");
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected)) ? match[1] : null;
}

export function readSessionCookie(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) return value.join("=");
  }
  return null;
}

export function sessionCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
