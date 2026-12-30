import { FINDINGS_INDEX, indexerSearch, totalHits, type SearchHit } from "./indexerClient";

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

/** Wazuh 5.0 WCS string severity mappings. */
export const WCS_SEVERITY_LEVELS: Record<AlertSeverity, readonly string[]> = {
  critical: ["critical"],
  high: ["high"],
  medium: ["medium"],
  low: ["low", "informational"],
};
export const WCS_LOG_LEVELS: Record<LogLevel, readonly string[]> = {
  error: ["critical", "high"],
  warn: ["medium"],
  info: ["low", "informational"],
  debug: ["informational"],
};

export function wcsLevelToNumeric(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "critical") return 15;
    if (normalized === "high") return 12;
    if (normalized === "medium") return 8;
    if (normalized === "low") return 5;
    if (normalized === "informational" || normalized === "info") return 3;
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) return Math.max(0, Math.trunc(parsed));
  }
  return 0;
}

export function buildSeverityFilter(severity: AlertSeverity): object {
  return {
    bool: {
      should: [
        { range: { "rule.level": SEVERITY_RANGES[severity] } },
        { terms: { "wazuh.rule.level": [...WCS_SEVERITY_LEVELS[severity]] } },
      ],
      minimum_should_match: 1,
    },
  };
}

export function buildLogLevelFilter(level: LogLevel): object {
  return {
    bool: {
      should: [
        { range: { "rule.level": LOG_LEVEL_RANGES[level] } },
        { terms: { "wazuh.rule.level": [...WCS_LOG_LEVELS[level]] } },
      ],
      minimum_should_match: 1,
    },
  };
}

export function buildAgentIdFilter(agentId: string): object {
  return {
    bool: {
      should: [{ term: { "agent.id": agentId } }, { term: { "wazuh.agent.id": agentId } }],
      minimum_should_match: 1,
    },
  };
}

export function buildAgentNameFilter(agentName: string): object {
  return {
    bool: {
      should: [{ term: { "agent.name": agentName } }, { term: { "wazuh.agent.name": agentName } }],
      minimum_should_match: 1,
    },
  };
}

function rangeName<K extends string>(ranges: Record<K, { gte: number; lt?: number }>, level: number): K {
  const entries = Object.entries(ranges) as [K, { gte: number; lt?: number }][];
  return (entries.find(([, r]) => level >= r.gte && (r.lt === undefined || level < r.lt)) ?? entries.at(-1)!)[0];
}

export const severityFromLevel = (level: number): AlertSeverity => rangeName(SEVERITY_RANGES, level);
export const logLevelFromRule = (level: number): LogLevel => rangeName(LOG_LEVEL_RANGES, level);

function asArray(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return typeof value === "string" ? [value] : [];
}

export interface RawAlert {
  "@timestamp"?: string;
  timestamp?: string;
  message?: string;
  full_log?: string;
  location?: string;
  // Wazuh 4.x fields
  rule?: {
    id?: string;
    level?: number | string;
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
  // Wazuh 5.0 WCS fields
  wazuh?: {
    rule?: {
      id?: string;
      level?: string | number;
      title?: string;
      description?: string;
      groups?: string[];
    };
    agent?: {
      id?: string;
      name?: string;
      ip?: string;
    };
  };
  threat?: {
    technique?: { id?: string | string[] };
    tactic?: { name?: string | string[] };
  };
  source?: {
    ip?: string;
    user?: { name?: string };
  };
  user?: { name?: string };
  event?: {
    original?: string;
    category?: string | string[];
    module?: string;
  };
  log?: { file?: { path?: string } };
  host?: { ip?: string | string[]; name?: string };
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
  const src = hit?._source ?? ({} as RawAlert);
  const rawLevel = src.wazuh?.rule?.level ?? src.rule?.level;
  const level = wcsLevelToNumeric(rawLevel);
  const data = src.data ?? {};
  const hostIp = Array.isArray(src.host?.ip) ? src.host.ip[0] : src.host?.ip;
  const groups = [
    ...asArray(src.wazuh?.rule?.groups),
    ...asArray(src.rule?.groups),
    ...asArray(src.event?.category),
  ];
  const mitreIds = [
    ...new Set([...asArray(src.threat?.technique?.id), ...asArray(src.rule?.mitre?.id)]),
  ];
  const mitreTactics = [
    ...new Set([...asArray(src.threat?.tactic?.name), ...asArray(src.rule?.mitre?.tactic)]),
  ];
  return {
    id: hit._id,
    timestamp: src["@timestamp"] ?? src.timestamp ?? null,
    severity: severityFromLevel(level),
    rule: {
      id: src.wazuh?.rule?.id ?? src.rule?.id ?? "unknown",
      level,
      description:
        src.wazuh?.rule?.title ??
        src.wazuh?.rule?.description ??
        src.rule?.description ??
        src.message ??
        "No description",
      groups: [...new Set(groups)],
      mitre: { ids: mitreIds, tactics: mitreTactics },
    },
    agent: {
      id: src.wazuh?.agent?.id ?? src.agent?.id ?? "000",
      name: src.wazuh?.agent?.name ?? src.agent?.name ?? src.host?.name ?? "unknown",
      ip: src.wazuh?.agent?.ip ?? src.agent?.ip ?? hostIp ?? null,
    },
    srcIp:
      src.source?.ip ??
      data.srcip ??
      data.src_ip ??
      data.rhost ??
      data.remote_ip ??
      data.aws?.sourceIPAddress ??
      data.win?.eventdata?.ipAddress ??
      null,
    user:
      src.source?.user?.name ??
      src.user?.name ??
      data.srcuser ??
      data.user ??
      data.dstuser ??
      null,
    location: src.log?.file?.path ?? src.location ?? null,
    fullLog: src.event?.original ?? src.full_log ?? src.message ?? null,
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
  const response = await indexerSearch<RawAlert>(FINDINGS_INDEX, {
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
