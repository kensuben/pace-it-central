// Server-only runtime configuration. Every getter reads process.env on demand.

const MIN_SECRET_LENGTH = 32;

function read(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

function requireSecret(value: string | undefined, name: string): string {
  if (!value || value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} must be set to at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return value;
}

export function getJwtSecret(): string {
  return requireSecret(read("JWT_SECRET"), "JWT_SECRET");
}

export function getEncryptionSecret(): string {
  return requireSecret(read("ENCRYPTION_KEY") ?? read("JWT_SECRET"), "ENCRYPTION_KEY (or JWT_SECRET)");
}

export function getAllowedOrigin(): string | null {
  const value = read("ALLOWED_ORIGIN") ?? read("APP_BASE_URL");
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export interface ServiceCredentials {
  url: string;
  username: string;
  password: string;
}

function readCredentials(url: string | undefined, username: string | undefined, password: string | undefined) {
  if (!url || !username || !password) return null;
  return { url: url.replace(/\/+$/, ""), username, password } satisfies ServiceCredentials;
}

/** Null when Wazuh is not (fully) configured; there are no defaults. */
export function getWazuhApiCredentials(): ServiceCredentials | null {
  return readCredentials(
    read("WAZUH_API_URL") ?? read("WAZUH_MANAGER_URL"),
    read("WAZUH_API_USER"),
    read("WAZUH_API_PASSWORD"),
  );
}

export function getWazuhIndexerConfig(): ServiceCredentials | null {
  return readCredentials(
    read("WAZUH_INDEXER_URL"),
    read("WAZUH_INDEXER_USER"),
    read("WAZUH_INDEXER_PASSWORD"),
  );
}

export function getWazuhManagerHost(): string | null {
  const explicit = read("WAZUH_MANAGER_HOST");
  if (explicit) return explicit;
  const url = read("WAZUH_API_URL") ?? read("WAZUH_MANAGER_URL");
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** TLS verification stays on unless explicitly disabled. */
export function isTlsVerifyDisabled(): boolean {
  return read("WAZUH_TLS_VERIFY")?.toLowerCase() === "false";
}
