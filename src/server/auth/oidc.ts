import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
  type JsonWebKey,
} from "node:crypto";

import { getJwtSecret } from "@/lib/env";
import { isSafePublicUrl } from "@/lib/security";
import { decryptSecret } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";

export const OIDC_TX_COOKIE_NAME = "pace_oidc_tx";
export const OIDC_TX_TTL_SECONDS = 10 * 60;

export interface OidcConfig {
  enabled: boolean;
  providerName: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string | null;
  allowedDomains: string[];
  autoProvision: boolean;
}

export interface OidcDiscoveryMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export interface OidcTxPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectTo: string;
  exp: number;
}

export interface VerifiedIdToken {
  sub: string;
  email: string;
  name: string;
}

export interface JwkKey extends JsonWebKey {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
}

const discoveryCache = new Map<string, { expiresAt: number; metadata: OidcDiscoveryMetadata }>();
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

function signTxBody(encoded: string): string {
  return createHmac("sha256", getJwtSecret()).update(`pace-oidc-tx:${encoded}`).digest("base64url");
}

export function signOidcTxCookie(payload: Omit<OidcTxPayload, "exp">, nowSec = Math.floor(Date.now() / 1000)): string {
  const full: OidcTxPayload = { ...payload, exp: nowSec + OIDC_TX_TTL_SECONDS };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  return `${encoded}.${signTxBody(encoded)}`;
}

export function verifyOidcTxCookie(
  cookieValue: string | null | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): OidcTxPayload | null {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = signTxBody(parts[0]);
  const a = Buffer.from(parts[1], "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as OidcTxPayload;
    if (
      !parsed ||
      typeof parsed.state !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      typeof parsed.redirectTo !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readCookieValue(request: Request, cookieName: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === cookieName) return rest.join("=");
  }
  return null;
}

export function isAllowedSsoDomain(email: string, allowedDomains: string[]): boolean {
  if (allowedDomains.length === 0) return false;
  const atIdx = email.lastIndexOf("@");
  if (atIdx <= 0) return false;
  const domain = email.slice(atIdx + 1).trim().toLowerCase();
  return allowedDomains.some((allowed) => allowed.trim().toLowerCase() === domain);
}

function normalizeIssuer(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export async function loadOidcConfig(): Promise<OidcConfig | null> {
  try {
    const row = await getPrismaClient().integrationConfig.findUnique({ where: { key: "sso" } });
    if (row) {
      const json = (row.configJson ?? {}) as Record<string, unknown>;
      const enabled = json.enabled === true;
      const issuerUrl = typeof json.issuerUrl === "string" ? normalizeIssuer(json.issuerUrl) : "";
      const clientId = typeof json.clientId === "string" ? json.clientId.trim() : "";
      let clientSecret: string | null = null;
      if (row.secretsEnc) {
        try {
          const parsed = JSON.parse(decryptSecret(row.secretsEnc)) as Record<string, unknown>;
          if (typeof parsed.clientSecret === "string" && parsed.clientSecret) {
            clientSecret = parsed.clientSecret;
          }
        } catch {
          clientSecret = null;
        }
      }
      if (!enabled || !issuerUrl || !clientId) return null;
      const allowedDomains = Array.isArray(json.allowedDomains)
        ? json.allowedDomains.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
        : ["pace.edu.vn"];
      return {
        enabled: true,
        providerName:
          typeof json.providerName === "string" && json.providerName.trim()
            ? json.providerName.trim()
            : "SSO",
        issuerUrl,
        clientId,
        clientSecret,
        allowedDomains,
        autoProvision: json.autoProvision === true,
      };
    }
  } catch {
    // Fall through to env variables if DB row cannot be read.
  }

  const issuerUrl = process.env.OIDC_ISSUER_URL ? normalizeIssuer(process.env.OIDC_ISSUER_URL) : "";
  const clientId = process.env.OIDC_CLIENT_ID?.trim() ?? "";
  if (!issuerUrl || !clientId) return null;
  const allowedDomains = (process.env.OIDC_ALLOWED_DOMAINS ?? "pace.edu.vn")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return {
    enabled: true,
    providerName: process.env.OIDC_PROVIDER_NAME?.trim() || "SSO",
    issuerUrl,
    clientId,
    clientSecret: process.env.OIDC_CLIENT_SECRET?.trim() || null,
    allowedDomains,
    autoProvision: process.env.OIDC_AUTO_PROVISION === "true",
  };
}

export async function discoverOidcMetadata(
  issuerUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<OidcDiscoveryMetadata> {
  const normalized = normalizeIssuer(issuerUrl);
  const cached = discoveryCache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) return cached.metadata;

  const discoveryUrl = `${normalized}/.well-known/openid-configuration`;
  if (!isSafePublicUrl(discoveryUrl)) {
    throw new Error("OIDC issuer URL must be a public https:// address.");
  }

  const response = await fetchFn(discoveryUrl, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`OIDC discovery failed (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as Partial<OidcDiscoveryMetadata>;
  if (
    !body.authorization_endpoint ||
    !body.token_endpoint ||
    !body.jwks_uri ||
    !isSafePublicUrl(body.authorization_endpoint) ||
    !isSafePublicUrl(body.token_endpoint) ||
    !isSafePublicUrl(body.jwks_uri)
  ) {
    throw new Error("OIDC discovery document contains invalid endpoints.");
  }
  const metadata: OidcDiscoveryMetadata = {
    issuer: normalizeIssuer(body.issuer ?? normalized),
    authorization_endpoint: body.authorization_endpoint,
    token_endpoint: body.token_endpoint,
    jwks_uri: body.jwks_uri,
  };
  discoveryCache.set(normalized, { expiresAt: Date.now() + DISCOVERY_TTL_MS, metadata });
  return metadata;
}

const RSA_ALG_TO_NODE: Record<string, string> = {
  RS256: "RSA-SHA256",
  RS384: "RSA-SHA384",
  RS512: "RSA-SHA512",
};

export function verifyIdTokenJwt(
  idToken: string,
  options: {
    issuer: string;
    clientId: string;
    expectedNonce: string;
    jwks: JwkKey[];
    nowSec?: number;
  },
): VerifiedIdToken {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const segments = idToken.split(".");
  if (segments.length !== 3 || !segments[0] || !segments[1] || !segments[2]) {
    throw new Error("Malformed ID token.");
  }

  const header = JSON.parse(Buffer.from(segments[0], "base64url").toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  const nodeAlg = header.alg ? RSA_ALG_TO_NODE[header.alg] : undefined;
  if (!nodeAlg) {
    throw new Error(`Unsupported ID token signing algorithm: ${header.alg ?? "missing"}.`);
  }

  const rsaKeys = options.jwks.filter(
    (key) => key.kty === "RSA" && (!key.use || key.use === "sig"),
  );
  const selectedKey = header.kid
    ? rsaKeys.find((key) => key.kid === header.kid)
    : rsaKeys.length === 1
      ? rsaKeys[0]
      : undefined;
  if (!selectedKey) {
    throw new Error("No matching RSA signing key found in JWKS.");
  }

  const publicKey = createPublicKey({ key: selectedKey, format: "jwk" });
  const signingInput = Buffer.from(`${segments[0]}.${segments[1]}`, "utf8");
  const signature = Buffer.from(segments[2], "base64url");
  if (!cryptoVerify(nodeAlg, signingInput, publicKey, signature)) {
    throw new Error("ID token signature verification failed.");
  }

  const claims = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

  const expectedIssuer = normalizeIssuer(options.issuer);
  const tokenIssuer = typeof claims.iss === "string" ? normalizeIssuer(claims.iss) : "";
  if (tokenIssuer !== expectedIssuer) {
    throw new Error("ID token issuer mismatch.");
  }

  const aud = claims.aud;
  const audValid =
    aud === options.clientId || (Array.isArray(aud) && aud.includes(options.clientId));
  if (!audValid) {
    throw new Error("ID token audience mismatch.");
  }

  const exp = typeof claims.exp === "number" ? claims.exp : 0;
  if (exp <= nowSec - 30) {
    throw new Error("ID token has expired.");
  }

  if (typeof claims.nbf === "number" && claims.nbf > nowSec + 60) {
    throw new Error("ID token is not yet valid.");
  }

  if (typeof claims.nonce !== "string" || claims.nonce !== options.expectedNonce) {
    throw new Error("ID token nonce mismatch.");
  }

  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  const sub = typeof claims.sub === "string" ? claims.sub.trim() : "";
  if (!sub || !email) {
    throw new Error("ID token is missing required sub or email claim.");
  }
  if (claims.email_verified === false) {
    throw new Error("Email address is not verified by the identity provider.");
  }

  const name =
    typeof claims.name === "string" && claims.name.trim()
      ? claims.name.trim().slice(0, 120)
      : email.split("@")[0] ?? "SSO User";

  return { sub, email, name };
}
