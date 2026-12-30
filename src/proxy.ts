import { type NextRequest, NextResponse } from "next/server";

import { getAllowedOrigin } from "@/lib/env";
import { canAccess, getSessionUser } from "@/server/auth";

// Next 16 runs proxy on the Node.js runtime, so sessions are checked against PostgreSQL here.
// This is what protects pre-existing pages and routes that do not call requireRole themselves.

const PUBLIC_PATHS = new Set([
  "/login",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/oidc/status",
  "/api/auth/oidc/start",
  "/api/auth/oidc/callback",
  "/api/health",
  "/favicon.ico",
]);
// Discovery routes authenticate their own bearer tokens (collectors have no browser session).
const DISCOVERY_PATH =
  /^\/api\/discovery(\/(collectors|scopes|runs(\/[^/]+(\/cancel)?)?|collector\/(claim|heartbeat|batches|finalize)))?$/;
const METRICS_INGEST_PATH = /^\/api\/soc\/metrics\/ingest$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json(
    { data: null, meta: {}, errors: [{ code, message }] },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser clients; SameSite=Strict covers browsers.
  if (origin === getAllowedOrigin()) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isDiscoveryClient =
    DISCOVERY_PATH.test(pathname) && request.headers.get("authorization")?.startsWith("Bearer ");
  const isMetricsIngestClient =
    request.method === "POST" &&
    METRICS_INGEST_PATH.test(pathname) &&
    request.headers.get("authorization")?.startsWith("Bearer ");
  if (isDiscoveryClient || isMetricsIngestClient) return NextResponse.next();

  if (!SAFE_METHODS.has(request.method) && !isSameOrigin(request)) {
    return errorResponse(403, "CROSS_ORIGIN_REJECTED", "Cross-origin request rejected.");
  }
  if (PUBLIC_PATHS.has(pathname) || pathname.startsWith("/api/health/")) return NextResponse.next();

  const isApi = pathname === "/api" || pathname.startsWith("/api/");
  let user;
  try {
    user = await getSessionUser(request);
  } catch (error) {
    console.error("Session verification failed", error);
    return errorResponse(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable.");
  }

  if (!user) {
    if (isApi) return errorResponse(401, "UNAUTHENTICATED", "Authentication is required.");
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("redirect", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  // Only the overview page (which hosts the 2FA dialog) and the account endpoints stay reachable.
  if (user.mustEnableTotp && pathname !== "/" && !pathname.startsWith("/api/auth/")) {
    if (isApi || !SAFE_METHODS.has(request.method)) {
      return errorResponse(403, "TOTP_SETUP_REQUIRED", "Enable two-factor authentication to continue.");
    }
    return NextResponse.redirect(new URL("/", request.url));
  }

  if (!canAccess(user.role, request.method, pathname)) {
    if (isApi || !SAFE_METHODS.has(request.method)) {
      return errorResponse(403, "FORBIDDEN", "You do not have permission to perform this action.");
    }
    return NextResponse.redirect(new URL("/", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/).*)"],
};
