import { getPrismaClient } from "@/server/db/client";

import type { NormalizedAlert } from "./alertSources/types";
import { FINDINGS_INDEX, indexerSearch, totalHits } from "./indexerClient";
import { notifyAlert } from "./notifierService";

/**
 * Counts failed logons and runs Release A correlations on the event/findings stream.
 * Wazuh 5.0 has no frequency rules, and Alerting monitors write outside the findings index,
 * so these rules live in Git, are unit-tested, and enter the standard triage queue.
 */
const EVENTS = "wazuh-events-v5-*";
const HOUR_MS = 3_600_000;

export interface ThresholdRule {
  id: string;
  title: string;
  mitreId: string;
  /** Fields that identify one attack; a document missing one of them is not counted. */
  groupBy: readonly string[];
  threshold: number;
  windowMinutes: number;
  /** Password spraying: how many distinct accounts one source must have tried. */
  minDistinctUsers?: number;
  /** Password spraying: max failures allowed per single account to avoid counting brute force. */
  maxPerUser?: number;
}

export const THRESHOLD_RULES: readonly ThresholdRule[] = [
  {
    id: "PACE-BF-001A",
    title: "Đoán mật khẩu: nhiều lần đăng nhập sai vào một tài khoản trên một máy",
    mitreId: "T1110.001",
    groupBy: ["source.ip", "user.name", "wazuh.agent.id"],
    threshold: 8,
    windowMinutes: 5,
  },
  {
    id: "PACE-BF-001B",
    title: "Password spraying (IAM-03): một nguồn thử nhiều tài khoản",
    mitreId: "T1110.003",
    groupBy: ["source.ip", "wazuh.agent.id"],
    threshold: 10,
    windowMinutes: 10,
    minDistinctUsers: 10,
    maxPerUser: 3,
  },
];

interface Bucket {
  key: Record<string, string>;
  doc_count: number;
  users?: { value?: number };
  per_user?: { buckets?: Array<{ key: string; doc_count: number }> };
  last_fail?: { value?: number };
  last?: { hits?: { hits?: { _source?: Record<string, unknown> }[] } };
}

export function buildThresholdQuery(rule: ThresholdRule, now: Date) {
  const from = new Date(now.getTime() - rule.windowMinutes * 60_000).toISOString();
  return {
    size: 0,
    query: {
      bool: {
        filter: [
          { range: { "@timestamp": { gte: from, lte: now.toISOString() } } },
          { term: { "event.category": "authentication" } },
          { term: { "event.outcome": "failure" } },
        ],
      },
    },
    aggs: {
      groups: {
        composite: {
          size: 1000,
          sources: rule.groupBy.map((field) => ({ [field]: { terms: { field } } })),
        },
        aggs: {
          users: { cardinality: { field: "user.name" } },
          ...(rule.maxPerUser
            ? { per_user: { terms: { field: "user.name", size: 50 } } }
            : {}),
          last: {
            top_hits: {
              size: 1,
              sort: [{ "@timestamp": "desc" }],
              _source: ["wazuh.agent", "source.ip", "user.name"],
            },
          },
        },
      },
    },
  };
}

export async function runThresholdMonitors(
  now = new Date(),
  search: typeof indexerSearch = indexerSearch,
  rules: readonly ThresholdRule[] = THRESHOLD_RULES,
): Promise<NormalizedAlert[]> {
  const alerts: NormalizedAlert[] = [];
  for (const rule of rules) {
    const response = await search(EVENTS, buildThresholdQuery(rule, now));
    const buckets = (response.aggregations?.groups?.buckets ?? []) as unknown as Bucket[];
    for (const { key, doc_count: count, users, per_user, last } of buckets) {
      if (count < rule.threshold) continue;
      if (rule.minDistinctUsers) {
        if ((users?.value ?? 0) < rule.minDistinctUsers) continue;
        if (rule.maxPerUser && per_user?.buckets) {
          const qualifyingAccounts = per_user.buckets.filter((b) => b.doc_count <= rule.maxPerUser!).length;
          if (qualifyingAccounts < rule.minDistinctUsers) continue;
        }
      }
      const source = (last?.hits?.hits?.[0]?._source ?? {}) as { wazuh?: { agent?: { id?: string; name?: string } } };
      const agent = source.wazuh?.agent;
      const group = rule.groupBy.map((field) => key[field] ?? "").join("|");
      // One alert per group and hour: the unique (source, externalId) key drops repeats.
      const slot = Math.floor(now.getTime() / HOUR_MS);
      alerts.push({
        externalId: `${rule.id}:${group}:${slot}`.slice(0, 250),
        occurredAt: now,
        ruleId: rule.id,
        ruleLevel: 12,
        ruleDescription: `${rule.title} (${count} lần trong ${rule.windowMinutes} phút)`,
        ruleGroups: ["authentication_failures"],
        mitreIds: [rule.mitreId],
        agentId: key["wazuh.agent.id"] ?? agent?.id ?? null,
        agentName: agent?.name ?? null,
        agentIp: null,
        srcIp: key["source.ip"] ?? null,
        dstIp: null,
        filePath: null,
        severity: "HIGH",
        sourceRuleLevel: null,
        sourceKind: "PACE_THRESHOLD",
        eventClass: "SECURITY_EVENT",
        rawJson: {
          rule: rule.id,
          count,
          distinctUsers: users?.value ?? null,
          group: key,
          windowMinutes: rule.windowMinutes,
        },
      });
    }
  }
  return alerts;
}

/**
 * IAM-02: Successful authentication after >=8 failures on the EXACT SAME
 * (source.ip, user.name, wazuh.agent.id) tuple within 15 minutes.
 * Never correlates two different users behind shared NAT.
 */
export async function runIam02Correlation(
  now = new Date(),
  search: typeof indexerSearch = indexerSearch,
  options: { threshold?: number; windowMinutes?: number } = {},
): Promise<NormalizedAlert[]> {
  const threshold = options.threshold ?? 8;
  const windowMinutes = options.windowMinutes ?? 15;
  const from = new Date(now.getTime() - windowMinutes * 60_000).toISOString();
  const to = now.toISOString();

  const failRes = await search(EVENTS, {
    size: 0,
    query: {
      bool: {
        filter: [
          { range: { "@timestamp": { gte: from, lte: to } } },
          { term: { "event.category": "authentication" } },
          { term: { "event.outcome": "failure" } },
        ],
      },
    },
    aggs: {
      groups: {
        composite: {
          size: 500,
          sources: [
            { "source.ip": { terms: { field: "source.ip" } } },
            { "user.name": { terms: { field: "user.name" } } },
            { "wazuh.agent.id": { terms: { field: "wazuh.agent.id" } } },
          ],
        },
        aggs: {
          last_fail: { max: { field: "@timestamp" } },
          last: {
            top_hits: {
              size: 1,
              sort: [{ "@timestamp": "desc" }],
              _source: ["wazuh.agent", "source.ip", "user.name"],
            },
          },
        },
      },
    },
  });

  const failBuckets = ((failRes.aggregations?.groups?.buckets ?? []) as unknown as Bucket[]).filter(
    (b) => b.doc_count >= threshold && b.key["source.ip"] && b.key["user.name"] && b.key["wazuh.agent.id"],
  );
  if (failBuckets.length === 0) return [];

  const alerts: NormalizedAlert[] = [];
  const slot = Math.floor(now.getTime() / HOUR_MS);

  for (const fb of failBuckets) {
    const srcIp = fb.key["source.ip"]!;
    const userName = fb.key["user.name"]!;
    const agentId = fb.key["wazuh.agent.id"]!;
    const lastFailTs = typeof fb.last_fail?.value === "number" ? fb.last_fail.value : null;

    const succRes = await search(EVENTS, {
      size: 1,
      sort: [{ "@timestamp": "desc" }],
      query: {
        bool: {
          filter: [
            { range: { "@timestamp": { gte: lastFailTs ? new Date(lastFailTs).toISOString() : from, lte: to } } },
            { term: { "event.category": "authentication" } },
            { term: { "event.outcome": "success" } },
            { term: { "source.ip": srcIp } },
            { term: { "user.name": userName } },
            { term: { "wazuh.agent.id": agentId } },
          ],
        },
      },
      _source: ["@timestamp", "wazuh.agent", "source.ip", "user.name"],
    });

    const hit = succRes.hits?.hits?.[0]?._source as
      | { "@timestamp"?: string; wazuh?: { agent?: { id?: string; name?: string } } }
      | undefined;
    if (!hit) continue;

    const succTs = hit["@timestamp"] ? Date.parse(hit["@timestamp"]) : Number.NaN;
    if (lastFailTs !== null && Number.isFinite(succTs) && succTs < lastFailTs) continue;

    const agent = hit.wazuh?.agent ??
      (fb.last?.hits?.hits?.[0]?._source as { wazuh?: { agent?: { id?: string; name?: string } } } | undefined)?.wazuh?.agent;

    alerts.push({
      externalId: `PACE-IAM-02:${srcIp}|${userName}|${agentId}:${slot}`.slice(0, 250),
      occurredAt: now,
      ruleId: "PACE-IAM-02",
      ruleLevel: 12,
      ruleDescription: `IAM-02: Đăng nhập thành công sau ${fb.doc_count} lần sai mật khẩu (${userName} từ ${srcIp})`,
      ruleGroups: ["authentication_success", "brute_force_followup"],
      mitreIds: ["T1110.001"],
      agentId,
      agentName: agent?.name ?? null,
      agentIp: null,
      srcIp,
      dstIp: null,
      filePath: null,
      severity: "HIGH",
      sourceRuleLevel: null,
      sourceKind: "PACE_CORRELATION",
      eventClass: "SECURITY_EVENT",
      rawJson: {
        rule: "PACE-IAM-02",
        srcIp,
        userName,
        agentId,
        failureCount: fb.doc_count,
        windowMinutes,
        successAt: hit["@timestamp"] ?? now.toISOString(),
      },
    });
  }
  return alerts;
}

/**
 * COR-01: Correlates a recent privilege escalation / privileged group change finding
 * (SOC-PE-001 / IAM-01) with a preceding authentication success on the same host
 * and principal within 30 minutes. Inherits child ATT&CK mappings (no own MITRE tag).
 */
export async function runCor01Correlation(
  now = new Date(),
  search: typeof indexerSearch = indexerSearch,
  options: { windowMinutes?: number } = {},
): Promise<NormalizedAlert[]> {
  const windowMinutes = options.windowMinutes ?? 30;
  const from = new Date(now.getTime() - windowMinutes * 60_000).toISOString();
  const to = now.toISOString();

  const privRes = await search(FINDINGS_INDEX, {
    size: 20,
    sort: [{ "@timestamp": "desc" }],
    query: {
      bool: {
        filter: [{ range: { "@timestamp": { gte: from, lte: to } } }],
        should: [
          { terms: { "wazuh.rule.mitre.subtechnique.id": ["T1548.003", "T1098.007"] } },
          { terms: { "rule.mitre.id": ["T1548.003", "T1098.007"] } },
          { terms: { "wazuh.rule.tags": ["pace.soc_pe_001", "pace.iam_01"] } },
        ],
        minimum_should_match: 1,
      },
    },
    _source: ["@timestamp", "wazuh.agent", "user.name", "source.ip", "wazuh.rule.title", "rule.description"],
  });

  const hits = privRes.hits?.hits ?? [];
  if (hits.length === 0) return [];

  const seen = new Set<string>();
  const alerts: NormalizedAlert[] = [];
  const slot = Math.floor(now.getTime() / HOUR_MS);

  for (const h of hits) {
    const src = (h._source ?? {}) as {
      "@timestamp"?: string;
      wazuh?: { agent?: { id?: string; name?: string }; rule?: { title?: string } };
      user?: { name?: string };
      source?: { ip?: string };
      rule?: { description?: string };
    };
    const agentId = src.wazuh?.agent?.id;
    const userName = src.user?.name?.trim() || "";
    if (!agentId) continue;
    const key = `${agentId}|${userName || "*"}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const privAt = src["@timestamp"] ? new Date(src["@timestamp"]) : now;
    const authFrom = new Date(privAt.getTime() - windowMinutes * 60_000).toISOString();
    const authFilter: Record<string, unknown>[] = [
      { range: { "@timestamp": { gte: authFrom, lte: privAt.toISOString() } } },
      { term: { "event.category": "authentication" } },
      { term: { "event.outcome": "success" } },
      { term: { "wazuh.agent.id": agentId } },
    ];
    if (userName) authFilter.push({ term: { "user.name": userName } });

    const authRes = await search(EVENTS, {
      size: 1,
      sort: [{ "@timestamp": "desc" }],
      query: { bool: { filter: authFilter } },
      _source: ["@timestamp", "source.ip", "user.name"],
    });
    const login = authRes.hits?.hits?.[0]?._source as { source?: { ip?: string }; user?: { name?: string } } | undefined;
    if (!login) continue;

    const principal = userName || login.user?.name || "unknown";
    alerts.push({
      externalId: `PACE-COR-01:${agentId}|${principal}:${slot}`.slice(0, 250),
      occurredAt: now,
      ruleId: "PACE-COR-01",
      ruleLevel: 12,
      ruleDescription: `COR-01: Phiên đăng nhập dẫn tới thay đổi đặc quyền (${principal} trên ${src.wazuh?.agent?.name ?? agentId})`,
      ruleGroups: ["correlation", "privilege_escalation"],
      mitreIds: [],
      agentId,
      agentName: src.wazuh?.agent?.name ?? null,
      agentIp: null,
      srcIp: login.source?.ip ?? src.source?.ip ?? null,
      dstIp: null,
      filePath: null,
      severity: "HIGH",
      sourceRuleLevel: null,
      sourceKind: "PACE_CORRELATION",
      eventClass: "SECURITY_EVENT",
      rawJson: {
        rule: "PACE-COR-01",
        agentId,
        principal,
        trigger: src.wazuh?.rule?.title ?? src.rule?.description ?? null,
        windowMinutes,
      },
    });
  }
  return alerts;
}

/**
 * OBS-02: Detects enabled, actively connected Wazuh sources whose event stream has produced
 * zero valid events across >2 cycles (default 30 minutes). Pure operational health check.
 */
export async function checkConnectedSilentSources(
  now = new Date(),
  deps: {
    search?: typeof indexerSearch;
    prisma?: ReturnType<typeof getPrismaClient>;
    notify?: typeof notifyAlert;
  } = {},
): Promise<{ checked: number; silent: number }> {
  const search = deps.search ?? indexerSearch;
  const prisma = deps.prisma ?? getPrismaClient();
  const notify = deps.notify ?? notifyAlert;

  const rawMin = Number.parseInt(process.env.SOC_OBS02_SILENT_MIN ?? "30", 10);
  const silentMin = Number.isFinite(rawMin) ? Math.min(1440, Math.max(5, rawMin)) : 30;
  const connectedSince = new Date(now.getTime() - 10 * 60_000);
  const eventSince = new Date(now.getTime() - silentMin * 60_000).toISOString();

  const sources = await prisma.alertSource.findMany({
    where: { isEnabled: true, type: "WAZUH", lastPolledAt: { gte: connectedSince } },
    select: { id: true, key: true, lastPolledAt: true },
  });
  if (sources.length === 0) return { checked: 0, silent: 0 };

  const response = await search(EVENTS, {
    size: 0,
    track_total_hits: true,
    query: { range: { "@timestamp": { gte: eventSince, lte: now.toISOString() } } },
  });
  const count = totalHits(response);
  if (count > 0) return { checked: sources.length, silent: 0 };

  for (const source of sources) {
    await notify({
      ruleId: "PACE-OBS-02",
      ruleDescription: `OBS-02: Nguồn ${source.key} đang kết nối nhưng không có event hợp lệ trong ${silentMin} phút qua`,
      level: 10,
      timestamp: now.toISOString(),
    }).catch((error: unknown) => console.warn("OBS-02 notify failed", error));
  }
  return { checked: sources.length, silent: sources.length };
}
