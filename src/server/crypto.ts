import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// Relative import so tsx scripts (seed, workers) resolve it without path aliases.
import { getEncryptionSecret } from "../lib/env";

const SCRYPT_KEY_LENGTH = 64;
const SECRET_PREFIX = "enc:v1:";

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEY_LENGTH);
  return `scrypt:${salt.toString("base64")}:${hash.toString("base64")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [scheme, salt, hash, ...rest] = storedHash.split(":");
  if (scheme !== "scrypt" || !salt || !hash || rest.length > 0) return false;
  const expected = Buffer.from(hash, "base64");
  if (expected.length !== SCRYPT_KEY_LENGTH) return false;
  const actual = scryptSync(password, Buffer.from(salt, "base64"), SCRYPT_KEY_LENGTH);
  return timingSafeEqual(actual, expected);
}

function encryptionKey(): Buffer {
  return createHash("sha256").update(`pace-it:secrets:v1:${getEncryptionSecret()}`).digest();
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64"));
  return `${SECRET_PREFIX}${parts.join(":")}`;
}

export function decryptSecret(stored: string): string {
  if (!stored.startsWith(SECRET_PREFIX)) throw new Error("Unsupported encrypted secret format.");
  const parts = stored.slice(SECRET_PREFIX.length).split(":");
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, "base64"));
  // Require the full 16-byte tag: GCM would otherwise accept truncated tags.
  if (parts.length !== 3 || iv.length !== 12 || tag.length !== 16) {
    throw new Error("Unsupported encrypted secret format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
