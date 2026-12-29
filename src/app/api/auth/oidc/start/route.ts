import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { getAllowedOrigin } from "@/lib/env";
import { safeRedirectPath } from "@/lib/security";
import {
  discoverOidcMetadata,
  generatePkcePair,
  loadOidcConfig,
  OIDC_TX_COOKIE_NAME,
  OIDC_TX_TTL_SECONDS,
  signOidcTxCookie,
} from "@/server/auth/oidc";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const redirectTo = safeRedirectPath(url.searchParams.get("redirect"));
  const origin = getAllowedOrigin() || url.origin;

  const config = await loadOidcConfig();
  if (!config) {
    return NextResponse.redirect(new URL("/login?ssoError=sso_disabled", origin));
  }

  try {
    const metadata = await discoverOidcMetadata(config.issuerUrl);
    const state = randomBytes(24).toString("base64url");
    const nonce = randomBytes(24).toString("base64url");
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const callbackUrl = `${origin}/api/auth/oidc/callback`;

    const authUrl = new URL(metadata.authorization_endpoint);
    authUrl.searchParams.set("client_id", config.clientId);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("redirect_uri", callbackUrl);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("nonce", nonce);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const response = NextResponse.redirect(authUrl);
    response.cookies.set(
      OIDC_TX_COOKIE_NAME,
      signOidcTxCookie({ state, nonce, codeVerifier, redirectTo }),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: OIDC_TX_TTL_SECONDS,
      },
    );
    return response;
  } catch (error) {
    console.error("OIDC start failed", error);
    return NextResponse.redirect(new URL("/login?ssoError=idp_unreachable", origin));
  }
}
