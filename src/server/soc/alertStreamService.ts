import { ALERT_INDEX, indexerSearch, totalHits, type SearchHit } from "./indexerClient";

export type AlertSeverity = "critical" | "high" | "medium" | "low";
export type LogLevel = "error" | "warn" | "info" | "debug";

/** Single source of truth for both filtering and mapping. Ranges are [gte, lt). */
export const SEVERITY_RANGES: Record<AlertSeverity, { gte: number; lt?: number }> = {
  critical: { gte: 15 },
  high: { gte: 12, lt: 15 },
  medium: { gte: 7, lt: 12 },
  low: { gte: 0, lt: 7 },
};
export const LOG_LEVEL_RANGES: Record<LogLevel, { gte: number; lt?: number }> = {
  error: { gte: 12 },
  warn: { gte: 7, lt: 12 },
  info: { gte: 3, lt: 7 },
  debug: { gte: 0, lt: 3 },
};

function rangeName<K extends string>(ranges: Record<K, { gte: number; lt?: number }>, level: number): K {
  const entries = Object.entries(ranges) as [K, { gte: number; lt?: number }][];
  return (entries.find(([, r]) => level >= r.gte && (r.lt === undefined || level < r.lt)) ?? entries.at(-1)!)[0];
}

export const severityFromLevel = (level: number): AlertSeverity => rangeName(SEVERITY_RANGES, level);
export const logLevelFromRule = (level: number): LogLevel => rangeName(LOG_LEVEL_RANGES, level);

export interface RawAlert {
  "@timestamp"?: string;
  timestamp?: string;
  full_log?: string;
  location?: string;
  rule?: {
    id?: string;
    level?: number;
    description?: string;
    groups?: string[];
    mitre?: { id?: string[]; tactic?: string[]; technique?: string[] };
  };
  agent?: { id?: string; name?: string; ip?: string };
  decoder?: { name?: string };
  predecoder?: { program_name?: string };
  data?: {
    srcip?: string;
    src_ip?: string;
    rhost?: string;
    remote_ip?: string;
    srcuser?: string;
    user?: string;
    dstuser?: string;
    aws?: { sourceIPAddress?: string };
    win?: { eventdata?: { ipAddress?: string } };
  };
}

export interface SocAlert {
  id: string;
  timestamp: string | null;
  severity: AlertSeverity;
  rule: {
    id: string;
    level: number;
    description: string;
    groups: string[];
    mitre: { ids: string[]; tactics: string[] };
  };
  agent: { id: string; name: string; ip: string | null };
  srcIp: string | null;
  user: string | null;
  location: string | null;
  fullLog: string | null;
}

export function normalizeAlert(hit: SearchHit<RawAlert>): SocAlert {
  const src = hit._source;
  const level = Number(src.rule?.level) || 0;
  const data = src.data ?? {};
  return {
    id: hit._id,
    timestamp: src["@timestamp"] ?? src.timestamp ?? null,
    severity: severityFromLevel(level),
    rule: {
      id: src.rule?.id ?? "unknown",
      level,
      description: src.rule?.description ?? "No description",
      groups: src.rule?.groups ?? [],
      mitre: { ids: src.rule?.mitre?.id ?? [], tactics: src.rule?.mitre?.tactic ?? [] },
    },
    agent: { id: src.agent?.id ?? "000", name: src.agent?.name ?? "unknown", ip: src.agent?.ip ?? null },
    srcIp:
      data.srcip ??
      data.src_ip ??
      data.rhost ??
      data.remote_ip ??
      data.aws?.sourceIPAddress ??
      data.win?.eventdata?.ipAddress ??
      null,
    user: data.srcuser ?? data.user ?? data.dstuser ?? null,
    location: src.location ?? null,
    fullLog: src.full_log ?? null,
  };
}

/** Insertion-ordered ID set with a hard size bound. */
export class AlertDedupe {
  private readonly seen = new Set<string>();
  constructor(private readonly max = 1000) {}

  filterNew<T extends { id: string }>(alerts: T[]): T[] {
    return alerts.filter((alert) => {
      if (this.seen.has(alert.id)) return false;
      this.seen.add(alert.id);
      if (this.seen.size > this.max) this.seen.delete(this.seen.values().next().value as string);
      return true;
    });
  }
}

export async function fetchRecentAlerts(size = 50): Promise<{ alerts: SocAlert[]; total: number }> {
  const response = await indexerSearch<RawAlert>(ALERT_INDEX, {
    size,
    sort: [{ "@timestamp": "desc" }],
    query: { range: { "@timestamp": { gte: "now-24h" } } },
  });
  return { alerts: (response.hits?.hits ?? []).map(normalizeAlert), total: totalHits(response) };
}

type RecentAlertsPayload = { alerts: SocAlert[]; total: number };
const recentAlertsCache = new Map<number, { expiresAt: number; data: RecentAlertsPayload }>();
const recentAlertsInFlight = new Map<number, Promise<RecentAlertsPayload>>();

export function resetRecentAlertsCache(): void {
  recentAlertsCache.clear();
  recentAlertsInFlight.clear();
}

/** Single-flight TTL cache so concurrent SSE streams share one OpenSearch query. */
export async function getCachedRecentAlerts(ttlMs = 4500, size = 50): Promise<RecentAlertsPayload> {
  const cached = recentAlertsCache.get(size);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const existing = recentAlertsInFlight.get(size);
  if (existing) return existing;

  const promise = fetchRecentAlerts(size)
    .then((data) => {
      recentAlertsCache.set(size, { expiresAt: Date.now() + ttlMs, data });
      return data;
    })
    .finally(() => {
      recentAlertsInFlight.delete(size);
    });
  recentAlertsInFlight.set(size, promise);
  return promise;
}
