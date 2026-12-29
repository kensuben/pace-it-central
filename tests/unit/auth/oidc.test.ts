import { generateKeyPairSync, sign } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSettings, updateSettings } from "@/server/admin/settingsService";
import {
  generatePkcePair,
  isAllowedSsoDomain,
  signOidcTxCookie,
  verifyIdTokenJwt,
  verifyOidcTxCookie,
  type JwkKey,
} from "@/server/auth/oidc";
import { decryptSecret } from "@/server/crypto";

const db = vi.hoisted(() => ({
  integrationConfig: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk: JwkKey = {
  ...(publicKey.export({ format: "jwk" }) as JwkKey),
  kid: "test-key-1",
  use: "sig",
  alg: "RS256",
};

function signJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", typ: "JWT", kid: "test-key-1" },
): string {
  const h = Buffer.from(JSON.stringify(header)).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url");
  return `${h}.${p}.${sig}`;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("JWT_SECRET", "unit-test-jwt-secret-0123456789abcdef012345");
  vi.stubEnv("ENCRYPTION_KEY", "unit-test-encryption-key-0123456789abcdef");
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("OIDC SSO helpers", () => {
  it("generates PKCE S256 pair and round-trips signed transaction cookie", () => {
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeChallenge.length).toBeGreaterThanOrEqual(43);

    const cookie = signOidcTxCookie(
      { state: "s1", nonce: "n1", codeVerifier: pkce.codeVerifier, redirectTo: "/soc" },
      1000,
    );
    expect(verifyOidcTxCookie(cookie, 1001)).toMatchObject({
      state: "s1",
      nonce: "n1",
      redirectTo: "/soc",
    });
    expect(verifyOidcTxCookie(cookie, 2000)).toBeNull();
    expect(verifyOidcTxCookie(`${cookie}x`, 1001)).toBeNull();
  });

  it("enforces exact allowed email domains", () => {
    expect(isAllowedSsoDomain("admin@pace.edu.vn", ["pace.edu.vn"])).toBe(true);
    expect(isAllowedSsoDomain("ADMIN@PACE.EDU.VN", ["pace.edu.vn"])).toBe(true);
    expect(isAllowedSsoDomain("user@evil-pace.edu.vn", ["pace.edu.vn"])).toBe(false);
    expect(isAllowedSsoDomain("user@gmail.com", ["pace.edu.vn"])).toBe(false);
  });

  it("verifies valid RS256 ID token and rejects tampered/invalid claims", () => {
    const nowSec = 1_700_000_000;
    const baseClaims = {
      iss: "https://accounts.google.com",
      aud: "pace-client-id",
      nonce: "nonce-123",
      sub: "google-sub-1",
      email: "nhan@pace.edu.vn",
      email_verified: true,
      name: "Nhan Nguyen",
      exp: nowSec + 300,
    };

    const valid = signJwt(baseClaims);
    expect(
      verifyIdTokenJwt(valid, {
        issuer: "https://accounts.google.com/",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toEqual({ sub: "google-sub-1", email: "nhan@pace.edu.vn", name: "Nhan Nguyen" });

    expect(() =>
      verifyIdTokenJwt(signJwt({ ...baseClaims, nonce: "wrong" }), {
        issuer: "https://accounts.google.com",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toThrow(/nonce/);

    expect(() =>
      verifyIdTokenJwt(signJwt({ ...baseClaims, aud: "other-client" }), {
        issuer: "https://accounts.google.com",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toThrow(/audience/);

    expect(() =>
      verifyIdTokenJwt(signJwt({ ...baseClaims, exp: nowSec - 100 }), {
        issuer: "https://accounts.google.com",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toThrow(/expired/);

    expect(() =>
      verifyIdTokenJwt(signJwt(baseClaims, { alg: "none" }), {
        issuer: "https://accounts.google.com",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toThrow(/Unsupported/);

    const parts = valid.split(".");
    const tampered = `${parts[0]}.${Buffer.from(JSON.stringify({ ...baseClaims, email: "evil@pace.edu.vn" })).toString("base64url")}.${parts[2]}`;
    expect(() =>
      verifyIdTokenJwt(tampered, {
        issuer: "https://accounts.google.com",
        clientId: "pace-client-id",
        expectedNonce: "nonce-123",
        jwks: [publicJwk],
        nowSec,
      }),
    ).toThrow(/signature/);
  });

  it("encrypts sso.clientSecret in settingsService and never leaks plaintext", async () => {
    const actor = {
      id: "admin-1",
      username: "root",
      email: "root@pace.edu.vn",
      name: "Root",
      role: "ADMIN" as const,
    };
    db.integrationConfig.findMany.mockResolvedValue([]);
    db.integrationConfig.findUnique.mockResolvedValue(null);
    await updateSettings(
      {
        sso: {
          enabled: true,
          providerName: "Google Workspace",
          issuerUrl: "https://accounts.google.com",
          clientId: "client-abc",
          clientSecret: "super-secret-oidc",
          allowedDomains: ["pace.edu.vn"],
          autoProvision: false,
        },
      },
      actor,
    );
    const saved = db.integrationConfig.upsert.mock.calls[0][0].update;
    expect(JSON.parse(decryptSecret(saved.secretsEnc))).toEqual({
      clientSecret: "super-secret-oidc",
    });

    db.integrationConfig.findMany.mockResolvedValue([
      { key: "sso", configJson: saved.configJson, secretsEnc: saved.secretsEnc, isEnabled: true },
    ]);
    const view = await getSettings();
    expect(view.sso).toMatchObject({ clientSecretConfigured: true });
    expect(JSON.stringify(view)).not.toContain("super-secret-oidc");
  });
});
