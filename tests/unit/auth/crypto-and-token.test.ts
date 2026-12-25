import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRateLimiter } from "@/server/auth/rateLimit";
import { createSessionToken, readSessionCookie, signSessionToken, verifySessionCookie } from "@/server/auth/sessionCookie";
import { decryptSecret, encryptSecret, hashPassword, hashSessionToken, verifyPassword } from "@/server/crypto";

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "test-jwt-secret-that-is-at-least-32-chars");
  vi.stubEnv("ENCRYPTION_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("passwords", () => {
  it("verifies only the right password and uses a random salt", () => {
    const hash = hashPassword("correct horse");
    expect(hash).toMatch(/^scrypt:[^:]+:[^:]+$/);
    expect(hashPassword("correct horse")).not.toBe(hash);
    expect(verifyPassword("correct horse", hash)).toBe(true);
    expect(verifyPassword("wrong", hash)).toBe(false);
    expect(verifyPassword("correct horse", "scrypt:abc:")).toBe(false);
    expect(verifyPassword("correct horse", "plaintext")).toBe(false);
  });
});

describe("secret encryption", () => {
  it("round-trips without exposing plaintext", () => {
    const encrypted = encryptSecret("api-key ✓");
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toContain("api-key");
    expect(decryptSecret(encrypted)).toBe("api-key ✓");
  });

  it("rejects tampering, truncated tags and the wrong key", () => {
    const encrypted = encryptSecret("secret-value");
    const [p, v, iv, tag, ct] = encrypted.split(":");
    const bytes = Buffer.from(ct, "base64");
    bytes[0] ^= 1;
    expect(() => decryptSecret([p, v, iv, tag, bytes.toString("base64")].join(":"))).toThrow();
    const short = Buffer.from(tag, "base64").subarray(0, 4).toString("base64");
    expect(() => decryptSecret([p, v, iv, short, ct].join(":"))).toThrow(/format/);
    vi.stubEnv("ENCRYPTION_KEY", "another-encryption-key-of-32-characters!");
    expect(() => decryptSecret(encrypted)).toThrow();
  });

  it("fails clearly without a long enough key", () => {
    vi.stubEnv("JWT_SECRET", "short");
    expect(() => encryptSecret("x")).toThrow(/at least 32/);
  });
});

describe("session cookie", () => {
  it("accepts its own signature and rejects tampering", () => {
    const token = createSessionToken();
    const cookie = signSessionToken(token);
    expect(verifySessionCookie(cookie)).toBe(token);
    const flipped = `${cookie.startsWith("A") ? "B" : "A"}${cookie.slice(1)}`;
    expect(verifySessionCookie(flipped)).toBeNull();
    expect(verifySessionCookie(token)).toBeNull();
    expect(verifySessionCookie(`${cookie}.x`)).toBeNull();
    vi.stubEnv("JWT_SECRET", "a-rotated-secret-that-is-also-32-chars-long");
    expect(verifySessionCookie(cookie)).toBeNull();
  });

  it("reads the cookie header and hashes tokens for storage", () => {
    const request = new Request("http://test", { headers: { cookie: "a=1; pace_session=abc.def" } });
    expect(readSessionCookie(request)).toBe("abc.def");
    expect(hashSessionToken("abc")).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("rate limiter", () => {
  it("limits per key, expires windows and stays bounded", () => {
    const limiter = createRateLimiter(2, 1000, 2);
    expect([limiter.hit("a", 0), limiter.hit("a", 1), limiter.hit("a", 2)]).toEqual([true, true, false]);
    expect(limiter.hit("a", 1001)).toBe(true);
    limiter.hit("b", 1002);
    limiter.hit("c", 1003); // Evicts "a".
    expect(limiter.hit("a", 1004)).toBe(true);
  });
});
