import { request as httpsRequest } from "node:https";

import { getWazuhApiCredentials, getWazuhIndexerConfig, isTlsVerifyDisabled, type ServiceCredentials } from "@/lib/env";
import { isSafeAdminServiceUrl } from "@/lib/security";
import { decryptSecret } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";

const TOKEN_TTL_MS = 14 * 60_000;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 200;
const TIMEOUT_MS = 15_000;

export class WazuhError extends Error {
  constructor(
    public readonly code: "NOT_CONFIGURED" | "INVALID_URL" | "AUTH_FAILED" | "NETWORK" | "HTTP_ERROR",
    message: string,
    public readonly status = 503,
  ) {
    super(message);
    this.name = "WazuhError";
  }
}

// ---------------------------------------------------------------- shared integration config

export interface IntegrationSettings {
  config: Record<string, unknown>;
  secrets: Record<string, string>;
}

/** Null when the row is absent or unreadable. Secrets are an AES-GCM encrypted JSON object. */
export async function loadIntegration(key: string): Promise<IntegrationSettings | null> {
  try {
    const row = await getPrismaClient().integrationConfig.findUnique({ where: { key } });
    if (!row) return null;
    const secrets = row.secretsEnc ? (JSON.parse(decryptSecret(row.secretsEnc)) as Record<string, string>) : {};
    return { config: (row.configJson ?? {}) as Record<string, unknown>, secrets };
  } catch {
    console.warn(`Integration settings "${key}" could not be read.`);
    return null;
  }
}

export function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function credentials(url: unknown, username: unknown, password: unknown): ServiceCredentials | null {
  const u = asText(url);
  const user = asText(username);
  const pass = typeof password === "string" && password ? password : undefined;
  return u && user && pass ? { url: u.replace(/\/+$/, ""), username: user, password: pass } : null;
}

export async function getWazuhManagerSettings(): Promise<ServiceCredentials | null> {
  const s = await loadIntegration("wazuh");
  const stored = s && credentials(s.config.managerUrl ?? s.config.apiUrl, s.config.apiUser, s.secrets.apiPassword);
  return stored || getWazuhApiCredentials();
}

export async function getIndexerSettings(): Promise<ServiceCredentials | null> {
  const s = await loadIntegration("wazuh");
  const stored = s && credentials(s.config.indexerUrl, s.config.indexerUser, s.secrets.indexerPassword);
  return stored || getWazuhIndexerConfig();
}

/** fetch() for on-prem Wazuh services. Certificates are verified unless WAZUH_TLS_VERIFY=false. */
export function serviceFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = TIMEOUT_MS, ...rest } = init;
  const signal = AbortSignal.timeout(timeoutMs);
  if (!isTlsVerifyDisabled() || !url.startsWith("https:")) {
    return fetch(url, { ...rest, redirect: "manual", cache: "no-store", signal });
  }
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: rest.method ?? "GET",
        headers: rest.headers as Record<string, string>,
        rejectUnauthorized: false,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const status = res.statusCode ?? 502;
          const body = [204, 205, 304].includes(status) ? null : Buffer.concat(chunks).toString("utf8");
          const retryAfter = res.headers["retry-after"];
          resolve(new Response(body, { status, headers: retryAfter ? { "retry-after": retryAfter } : {} }));
        });
      },
    );
    req.on("error", reject);
    req.end(typeof rest.body === "string" ? rest.body : undefined);
  });
}

/** Human readable transport failure that never echoes credentials. */
export function describeNetworkError(error: unknown, service: string): string {
  const err = error as { name?: string; code?: string; cause?: { code?: string } };
  const code = err?.cause?.code ?? err?.code ?? "";
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return `${service} request timed out.`;
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
    return `${service} TLS certificate verification failed (${code}). Trust its CA with NODE_EXTRA_CA_CERTS.`;
  }
  return `${service} is unreachable${code ? ` (${code})` : ""}.`;
}

export async function mapWithConcurrency<T, R>(items: T[], cap: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(cap, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]);
      }
    }),
  );
  return results;
}

// ---------------------------------------------------------------- Manager API client

let token: { key: string; value: string; expiresAt: number } | null = null;
let inFlightTokenPromise: Promise<string> | null = null;
const cache = new Map<string, { expiresAt: number; data: unknown }>();

export function resetWazuhClient(): void {
  token = null;
  inFlightTokenPromise = null;
  cache.clear();
}

async function requireSettings(): Promise<ServiceCredentials> {
  const settings = await getWazuhManagerSettings();
  if (!settings) throw new WazuhError("NOT_CONFIGURED", "Wazuh Manager API is not configured.");
  if (!isSafeAdminServiceUrl(settings.url)) throw new WazuhError("INVALID_URL", "Wazuh Manager URL is not allowed.");
  return settings;
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await serviceFetch(url, init);
  } catch (error) {
    throw new WazuhError("NETWORK", describeNetworkError(error, "Wazuh Manager"));
  }
}

async function authenticate(settings: ServiceCredentials, key: string): Promise<string> {
  const basic = Buffer.from(`${settings.username}:${settings.password}`).toString("base64");
  const response = await send(`${settings.url}/security/user/authenticate`, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}` },
  });
  const body = response.ok ? ((await response.json()) as { data?: { token?: string } }) : null;
  const value = body?.data?.token;
  if (!value) throw new WazuhError("AUTH_FAILED", `Wazuh authentication failed (HTTP ${response.status}).`, 502);
  token = { key, value, expiresAt: Date.now() + TOKEN_TTL_MS };
  return value;
}

export async function getWazuhToken(settings?: ServiceCredentials): Promise<string> {
  const active = settings ?? (await requireSettings());
  const key = `${active.url}|${active.username}|${active.password}`;
  if (token && token.key === key && token.expiresAt > Date.now()) return token.value;
  inFlightTokenPromise ??= authenticate(active, key).finally(() => {
    inFlightTokenPromise = null;
  });
  return inFlightTokenPromise;
}

export async function wazuhFetch<T = WazuhList>(
  path: string,
  init: { method?: string; body?: unknown; rawBody?: string; contentType?: string } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const settings = await requireSettings();
  const cacheKey = `${settings.url}${path}`;
  if (method === "GET") {
    const hit = cache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.data as T;
  }

  const encodedBody =
    init.rawBody !== undefined
      ? init.rawBody
      : init.body === undefined
        ? undefined
        : JSON.stringify(init.body);
  const contentType = init.contentType ?? "application/json";

  const call = async () =>
    send(`${settings.url}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await getWazuhToken(settings)}`, "Content-Type": contentType },
      body: encodedBody,
    });

  let response = await call();
  if (response.status === 401) {
    token = null;
    response = await call();
  }
  if (response.status === 429) {
    const seconds = Math.min(10, Math.max(1, Number(response.headers.get("retry-after")) || 1));
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    response = await call();
  }
  if (!response.ok) {
    const details = (await response.text().catch(() => "")).slice(0, 240);
    throw new WazuhError(
      "HTTP_ERROR",
      `Wazuh Manager returned HTTP ${response.status}${details ? `: ${details}` : "."}`,
      502,
    );
  }
  const data = (await response.json()) as T;
  if (method === "GET") {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data });
  } else {
    cache.clear();
  }
  return data;
}

/** Fetches a plain-text / XML file from Wazuh Manager (e.g. group agent.conf). */
export async function wazuhFetchText(path: string): Promise<string> {
  const settings = await requireSettings();
  const call = async () =>
    send(`${settings.url}${path}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${await getWazuhToken(settings)}` },
    });

  let response = await call();
  if (response.status === 401) {
    token = null;
    response = await call();
  }
  if (!response.ok) {
    throw new WazuhError("HTTP_ERROR", `Wazuh Manager returned HTTP ${response.status}.`, response.status === 404 ? 404 : 502);
  }
  return response.text();
}

export interface WazuhList<T = Record<string, unknown>> {
  data?: { affected_items?: T[]; total_affected_items?: number };
}

export interface WazuhAgent {
  id: string;
  name: string;
  ip?: string;
  registerIP?: string;
  status?: string;
  version?: string;
  lastKeepAlive?: string;
  dateAdd?: string;
  node_name?: string;
  group?: string[];
  group_config_status?: string;
  os?: { name?: string; version?: string; platform?: string };
}

export interface WazuhGroup {
  name: string;
  count?: number;
  mergedSum?: string;
  configSum?: string;
}

export interface WazuhEnrollmentToken {
  id: string;
  token?: string;
  address: string;
  expires?: string;
  max_uses?: number;
  uses?: number;
  description?: string;
  created_at?: string;
}

export async function listAgents(query = "limit=500"): Promise<WazuhAgent[]> {
  const result = await wazuhFetch<WazuhList<WazuhAgent>>(`/agents?${query}`);
  return result.data?.affected_items ?? [];
}

export async function listGroups(query = "limit=100"): Promise<WazuhGroup[]> {
  const result = await wazuhFetch<WazuhList<WazuhGroup>>(`/groups?${query}`);
  return result.data?.affected_items ?? [];
}

export async function listEnrollmentTokens(query = "limit=100"): Promise<WazuhEnrollmentToken[]> {
  const result = await wazuhFetch<WazuhList<WazuhEnrollmentToken>>(`/agents/enrollment-tokens?${query}`);
  return result.data?.affected_items ?? [];
}

export async function createEnrollmentToken(payload: {
  address: string;
  ttl?: string;
  max_uses?: number;
  description?: string;
  embed_ca?: boolean;
}): Promise<WazuhEnrollmentToken> {
  const result = await wazuhFetch<{
    data?: WazuhEnrollmentToken | { affected_items?: WazuhEnrollmentToken[] };
  }>("/agents/enrollment-tokens", {
    method: "POST",
    body: payload,
  });
  const data = result.data;
  if (data && "token" in data && typeof data.token === "string") return data as WazuhEnrollmentToken;
  const first = (data as { affected_items?: WazuhEnrollmentToken[] } | undefined)?.affected_items?.[0];
  if (first) return first;
  throw new WazuhError("HTTP_ERROR", "Wazuh Manager did not return an enrollment token.", 502);
}

export async function deleteEnrollmentToken(tokenId: string): Promise<void> {
  await wazuhFetch(`/agents/enrollment-tokens/${encodeURIComponent(tokenId)}`, { method: "DELETE" });
}

export interface ManagerHealthStatus {
  available: boolean;
  version?: string;
  message?: string;
}

/**
 * Probes Wazuh Manager API with multi-endpoint compatibility:
 * 1) `GET /` (supported on both Wazuh 5.0.0 and 4.x)
 * 2) `GET /manager/info` (Wazuh 4.x fallback if `/` is restricted/missing)
 * 3) `GET /agents?limit=1` (final fallback when `/manager/info` returns 404 on Wazuh 5.0)
 */
export async function checkManagerHealth(): Promise<ManagerHealthStatus> {
  try {
    const root = await wazuhFetch<{ data?: { api_version?: string; title?: string } }>("/");
    const rawVer = root.data?.api_version?.trim();
    const version = rawVer ? `v${rawVer.replace(/^v/i, "")}` : "connected";
    return { available: true, version };
  } catch (rootError) {
    if (!(rootError instanceof WazuhError) || rootError.code !== "HTTP_ERROR") {
      return {
        available: false,
        message: rootError instanceof Error ? rootError.message : "Wazuh Manager unreachable.",
      };
    }
  }

  try {
    const info = await wazuhFetch<WazuhList<{ version?: string }>>("/manager/info");
    const rawVer = info.data?.affected_items?.[0]?.version?.trim();
    return { available: true, version: rawVer || "connected" };
  } catch (infoError) {
    if (!(infoError instanceof WazuhError) || infoError.code !== "HTTP_ERROR") {
      return {
        available: false,
        message: infoError instanceof Error ? infoError.message : "Wazuh Manager unreachable.",
      };
    }
  }

  try {
    await wazuhFetch<WazuhList<WazuhAgent>>("/agents?limit=1");
    return { available: true, version: "connected" };
  } catch (error) {
    return {
      available: false,
      message: error instanceof Error ? error.message : "Wazuh Manager unreachable.",
    };
  }
}
