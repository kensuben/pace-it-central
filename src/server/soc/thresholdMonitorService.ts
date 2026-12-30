import type { NormalizedAlert } from "./alertSources/types";
import { indexerSearch } from "./indexerClient";

/**
 * Counts failed logons on the event stream. Wazuh 5.0 has no frequency rules, and an Alerting
 * monitor writes alerts outside the findings index that this app reads, so the count runs here:
 * the rule lives in Git, is unit-tested, and its result goes through the normal triage queue.
 */
const EVENTS = "wazuh-events-v5-*";

export interface ThresholdRule {
  id: string;
  title: string;
  mitreId: string;
  /** Fields that identify one attack; a document missing one of them is not counted. */
  groupBy: readonly [string, string];
  threshold: number;
  windowMinutes: number;
  /** Password spraying: how many different accounts one source must have tried. */
  minDistinctUsers?: number;
}

export const THRESHOLD_RULES: readonly ThresholdRule[] = [
  {
    id: "PACE-BF-001A",
    title: "Đoán mật khẩu: nhiều lần đăng nhập sai vào một tài khoản",
    mitreId: "T1110.001",
    groupBy: ["source.ip", "user.name"],
    threshold: 8,
    windowMinutes: 5,
  },
  {
    id: "PACE-BF-001B",
    title: "Password spraying: một nguồn thử nhiều tài khoản",
    mitreId: "T1110.003",
    groupBy: ["source.ip", "wazuh.agent.id"],
    threshold: 8,
    windowMinutes: 10,
    minDistinctUsers: 5,
  },
];

interface Bucket {
  key: Record<string, string>;
  doc_count: number;
  users?: { value?: number };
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
          last: { top_hits: { size: 1, sort: [{ "@timestamp": "desc" }], _source: ["wazuh.agent", "source.ip", "user.name"] } },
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
    for (const { key, doc_count: count, users, last } of buckets) {
      if (count < rule.threshold) continue;
      if (rule.minDistinctUsers && (users?.value ?? 0) < rule.minDistinctUsers) continue;
      const source = (last?.hits?.hits?.[0]?._source ?? {}) as { wazuh?: { agent?: { id?: string; name?: string } } };
      const agent = source.wazuh?.agent;
      const group = rule.groupBy.map((field) => key[field] ?? "").join("|");
      // One alert per group and hour: the unique (source, externalId) key drops the repeats.
      const slot = Math.floor(now.getTime() / 3_600_000);
      alerts.push({
        externalId: `${rule.id}:${group}:${slot}`.slice(0, 250),
        occurredAt: now,
        ruleId: rule.id,
        ruleLevel: 12,
        ruleDescription: `${rule.title} (${count} lần trong ${rule.windowMinutes} phút)`,
        ruleGroups: ["authentication_failures"],
        mitreIds: [rule.mitreId],
        agentId: agent?.id ?? null,
        agentName: agent?.name ?? null,
        agentIp: null,
        srcIp: key["source.ip"] ?? null,
        dstIp: null,
        filePath: null,
        severity: "HIGH",
        sourceRuleLevel: null,
        sourceKind: "PACE_THRESHOLD",
        eventClass: "SECURITY_EVENT",
        rawJson: { rule: rule.id, count, distinctUsers: users?.value ?? null, group: key, windowMinutes: rule.windowMinutes },
      });
    }
  }
  return alerts;
}
