import { isSafeAdminServiceUrl } from "@/lib/security";

import { describeNetworkError, getIndexerSettings, serviceFetch } from "./wazuhClient";

export const FINDINGS_INDEX = "wazuh-findings-v5-*,wazuh-alerts-*";
export const EVENTS_INDEX = "wazuh-events-v5-*,wazuh-findings-v5-*,wazuh-alerts-*";
export const ALERT_INDEX = FINDINGS_INDEX;
export const INVENTORY_HARDWARE_INDEX = "wazuh-states-inventory-hardware*";
export const INVENTORY_SYSTEM_INDEX = "wazuh-states-inventory-system*";
export const INVENTORY_PORTS_INDEX = "wazuh-states-inventory-ports*";
export const INVENTORY_PACKAGES_INDEX = "wazuh-states-inventory-packages*";
export const INVENTORY_INTERFACES_INDEX = "wazuh-states-inventory-interfaces*";

export class IndexerError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: "NOT_CONFIGURED" | "INVALID_URL" | "AUTH_FAILED" | "NETWORK" | "HTTP_ERROR",
    public readonly details?: string,
  ) {
    super(message);
    this.name = "IndexerError";
  }
}

export interface SearchHit<T> {
  _id: string;
  _source: T;
}

export interface Bucket {
  key: string | number;
  key_as_string?: string;
  doc_count: number;
  [sub: string]: unknown;
}

export interface SearchResponse<T = Record<string, unknown>> {
  hits?: { total?: { value?: number } | number; hits?: SearchHit<T>[] };
  aggregations?: Record<string, { buckets?: Bucket[] } | undefined>;
  _shards?: { total?: number };
}

export function totalHits(response: SearchResponse<unknown>): number {
  const total = response.hits?.total;
  return typeof total === "number" ? total : (total?.value ?? 0);
}

export async function indexerRequest<T>(
  path: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const settings = await getIndexerSettings();
  if (!settings) throw new IndexerError("Wazuh Indexer is not configured.", 503, "NOT_CONFIGURED");
  if (!isSafeAdminServiceUrl(settings.url)) {
    throw new IndexerError("Wazuh Indexer URL is not allowed.", 503, "INVALID_URL");
  }
  let response: Response;
  try {
    response = await serviceFetch(`${settings.url}${path}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers: {
        Authorization: `Basic ${Buffer.from(`${settings.username}:${settings.password}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      timeoutMs: opts.timeoutMs ?? 10_000,
    });
  } catch (error) {
    throw new IndexerError(describeNetworkError(error, "Wazuh Indexer"), 503, "NETWORK");
  }
  if (!response.ok) {
    let details = "";
    try {
      details = (await response.text()).slice(0, 500);
    } catch {
      details = "";
    }
    const code = response.status === 401 || response.status === 403 ? "AUTH_FAILED" : "HTTP_ERROR";
    throw new IndexerError(`Wazuh Indexer returned HTTP ${response.status}.`, response.status, code, details);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new IndexerError(describeNetworkError(error, "Wazuh Indexer response body"), 502, "NETWORK");
  }
}

export async function indexerSearch<T = Record<string, unknown>>(
  indexPattern: string,
  body: object,
  options: { fallbackBodyWithoutAggs?: object } = {},
): Promise<SearchResponse<T>> {
  const path = `/${indexPattern}/_search?ignore_unavailable=true&allow_no_indices=true`;
  try {
    return await indexerRequest<SearchResponse<T>>(path, { body });
  } catch (error) {
    // Some OpenSearch versions fail in the aggregation phase while plain searches work.
    if (
      options.fallbackBodyWithoutAggs &&
      error instanceof IndexerError &&
      (error.status === 500 || error.status === 400)
    ) {
      return indexerRequest<SearchResponse<T>>(path, { body: options.fallbackBodyWithoutAggs });
    }
    throw error;
  }
}

export async function checkIndexerHealth(): Promise<{ available: boolean; status?: string; message?: string }> {
  try {
    const health = await indexerRequest<{ status?: string }>("/_cluster/health");
    return { available: true, status: health.status };
  } catch (error) {
    return { available: false, message: error instanceof IndexerError ? error.message : "Indexer check failed." };
  }
}

export interface AlertIndexStat {
  index: string;
  docsCount: number;
  sizeBytes: number;
  health: string;
}

export async function getAlertIndicesStats(): Promise<AlertIndexStat[]> {
  const rows = await indexerRequest<Record<string, string>[]>(`/_cat/indices/${EVENTS_INDEX}?format=json&bytes=b`);
  return rows.map((row) => ({
    index: row.index,
    docsCount: Number(row["docs.count"]) || 0,
    sizeBytes: Number(row["store.size"]) || 0,
    health: row.health,
  }));
}
