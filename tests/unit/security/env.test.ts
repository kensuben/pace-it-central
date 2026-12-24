import { afterEach, describe, expect, it } from "vitest";

import {
  getAllowedOrigin,
  getEncryptionSecret,
  getJwtSecret,
  getWazuhApiCredentials,
  getWazuhIndexerConfig,
  getWazuhManagerHost,
  isTlsVerifyDisabled,
} from "@/lib/env";

const ENV_KEYS = [
  "JWT_SECRET",
  "ENCRYPTION_KEY",
  "ALLOWED_ORIGIN",
  "APP_BASE_URL",
  "WAZUH_API_URL",
  "WAZUH_MANAGER_URL",
  "WAZUH_API_USER",
  "WAZUH_API_PASSWORD",
  "WAZUH_INDEXER_URL",
  "WAZUH_INDEXER_USER",
  "WAZUH_INDEXER_PASSWORD",
  "WAZUH_MANAGER_HOST",
  "WAZUH_TLS_VERIFY",
] as const;

const ORIGINAL_ENV: Record<string, string | undefined> = Object.fromEntries(
  ENV_KEYS.map((key) => [key, process.env[key]]),
);

function clearEnv() {
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("env helpers", () => {
  describe("secrets", () => {
    it("reads a valid JWT_SECRET and rejects missing or short values", () => {
      clearEnv();
      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);

      process.env.JWT_SECRET = "too-short";
      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);

      const valid = "a".repeat(32);
      process.env.JWT_SECRET = `  ${valid}  `;
      expect(getJwtSecret()).toBe(valid);
    });

    it("prefers ENCRYPTION_KEY and falls back to JWT_SECRET", () => {
      clearEnv();
      expect(() => getEncryptionSecret()).toThrow(/ENCRYPTION_KEY/);

      const jwt = "j".repeat(32);
      const enc = "e".repeat(32);
      process.env.JWT_SECRET = jwt;
      expect(getEncryptionSecret()).toBe(jwt);

      process.env.ENCRYPTION_KEY = "short";
      expect(() => getEncryptionSecret()).toThrow(/ENCRYPTION_KEY/);

      process.env.ENCRYPTION_KEY = enc;
      expect(getEncryptionSecret()).toBe(enc);
    });
  });

  describe("getAllowedOrigin", () => {
    it("reads ALLOWED_ORIGIN, falls back to APP_BASE_URL, and handles invalid/unset values", () => {
      clearEnv();
      expect(getAllowedOrigin()).toBeNull();

      process.env.APP_BASE_URL = "http://127.0.0.1:3000/dashboard";
      expect(getAllowedOrigin()).toBe("http://127.0.0.1:3000");

      process.env.ALLOWED_ORIGIN = "https://it.example.com/some/path";
      expect(getAllowedOrigin()).toBe("https://it.example.com");

      process.env.ALLOWED_ORIGIN = "not-a-url";
      expect(getAllowedOrigin()).toBeNull();
    });
  });

  describe("Wazuh credentials and host", () => {
    it("returns normalized Manager API credentials or null when incomplete", () => {
      clearEnv();
      expect(getWazuhApiCredentials()).toBeNull();

      process.env.WAZUH_API_URL = "https://wazuh.internal:55000///";
      process.env.WAZUH_API_USER = "api-user";
      expect(getWazuhApiCredentials()).toBeNull();

      process.env.WAZUH_API_PASSWORD = "secret";
      expect(getWazuhApiCredentials()).toEqual({
        url: "https://wazuh.internal:55000",
        username: "api-user",
        password: "secret",
      });

      delete process.env.WAZUH_API_URL;
      process.env.WAZUH_MANAGER_URL = "https://manager.internal:55000/";
      expect(getWazuhApiCredentials()).toEqual({
        url: "https://manager.internal:55000",
        username: "api-user",
        password: "secret",
      });
    });

    it("returns normalized Indexer credentials or null when incomplete", () => {
      clearEnv();
      expect(getWazuhIndexerConfig()).toBeNull();

      process.env.WAZUH_INDEXER_URL = "https://indexer.internal:9200/";
      process.env.WAZUH_INDEXER_USER = "indexer";
      expect(getWazuhIndexerConfig()).toBeNull();

      process.env.WAZUH_INDEXER_PASSWORD = "secret";
      expect(getWazuhIndexerConfig()).toEqual({
        url: "https://indexer.internal:9200",
        username: "indexer",
        password: "secret",
      });
    });

    it("resolves WAZUH_MANAGER_HOST explicitly or from manager URL", () => {
      clearEnv();
      expect(getWazuhManagerHost()).toBeNull();

      process.env.WAZUH_API_URL = "not-a-valid-url";
      expect(getWazuhManagerHost()).toBeNull();

      process.env.WAZUH_API_URL = "https://wazuh.internal:55000";
      expect(getWazuhManagerHost()).toBe("wazuh.internal");

      delete process.env.WAZUH_API_URL;
      process.env.WAZUH_MANAGER_URL = "https://fallback.internal:55000";
      expect(getWazuhManagerHost()).toBe("fallback.internal");

      process.env.WAZUH_MANAGER_HOST = "enroll.internal";
      expect(getWazuhManagerHost()).toBe("enroll.internal");
    });

    it("keeps TLS verification enabled unless explicitly set to false", () => {
      clearEnv();
      expect(isTlsVerifyDisabled()).toBe(false);

      process.env.WAZUH_TLS_VERIFY = "true";
      expect(isTlsVerifyDisabled()).toBe(false);

      process.env.WAZUH_TLS_VERIFY = "false";
      expect(isTlsVerifyDisabled()).toBe(true);

      process.env.WAZUH_TLS_VERIFY = "FALSE";
      expect(isTlsVerifyDisabled()).toBe(true);
    });
  });
});
