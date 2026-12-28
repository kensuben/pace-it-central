import { z } from "zod";

import { requireAuth } from "@/server/auth";
import {
  buildAgentIdFilter,
  buildSeverityFilter,
  normalizeAlert,
  severityFromLevel,
  type RawAlert,
  type SocAlert,
} from "@/server/soc/alertStreamService";
import { FINDINGS_INDEX, IndexerError, indexerSearch, totalHits } from "@/server/soc/indexerClient";
import { wazuhFetch, type WazuhList } from "@/server/soc/wazuhClient";

import { agentIdSchema, handle, parseQuery, timeRangeSchema, upstream } from "../system/_shared";

const schema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  page: z.coerce.number().int().min(1).default(1),
  severity: z.enum(["critical", "high", "medium", "low"]).optional(),
  timeRange: timeRangeSchema,
  agentId: agentIdSchema.optional(),
  ruleGroup: z.string().max(100).optional(),
  search: z.string().max(200).optional(),
});

type Query = z.output<typeof schema>;

async function fromIndexer(q: Query) {
  const filter: object[] = [{ range: { "@timestamp": { gte: `now-${q.timeRange}`, lte: "now" } } }];
  if (q.severity) filter.push(buildSeverityFilter(q.severity));
  if (q.agentId) filter.push(buildAgentIdFilter(q.agentId));
  if (q.ruleGroup) {
    filter.push({
      bool: {
        should: [
          { term: { "rule.groups": q.ruleGroup } },
          { term: { "wazuh.rule.groups": q.ruleGroup } },
          { term: { "event.category": q.ruleGroup } },
        ],
        minimum_should_match: 1,
      },
    });
  }
  const must = q.search
    ? [
        {
          multi_match: {
            query: q.search,
            fields: [
              "wazuh.rule.title",
              "wazuh.rule.description",
              "event.original",
              "wazuh.agent.name",
              "message",
              "rule.description",
              "full_log",
              "agent.name",
              "data.*",
              "location",
            ],
            lenient: true,
          },
        },
      ]
    : [];
  const response = await indexerSearch<RawAlert>(FINDINGS_INDEX, {
    from: (q.page - 1) * q.limit,
    size: q.limit,
    track_total_hits: true,
    sort: [{ "@timestamp": "desc" }],
    query: { bool: { filter, must } },
  });
  return { source: "indexer", total: totalHits(response), alerts: (response.hits?.hits ?? []).map(normalizeAlert) };
}

const MANAGER_LEVELS: Record<string, number> = { critical: 15, error: 12, warning: 7 };

/** Manager daemon events only: agent, group and time filters do not exist there. */
async function fromManager(q: Query) {
  const result = await wazuhFetch<
    WazuhList<{ timestamp?: string; tag?: string; level?: string; description?: string }>
  >("/manager/logs?limit=500&sort=-timestamp");
  const needle = q.search?.toLowerCase();
  const alerts: SocAlert[] = (result.data?.affected_items ?? []).flatMap((log) => {
    const level = MANAGER_LEVELS[log.level?.toLowerCase() ?? ""];
    const description = log.description ?? log.tag ?? "Manager event";
    if (!level || (q.severity && severityFromLevel(level) !== q.severity)) return [];
    if (needle && !description.toLowerCase().includes(needle)) return [];
    return [
      {
        id: `manager-${log.timestamp}-${log.tag}-${description.slice(0, 64)}`,
        timestamp: log.timestamp ?? null,
        severity: severityFromLevel(level),
        rule: { id: log.tag ?? "manager", level, description, groups: ["manager"], mitre: { ids: [], tactics: [] } },
        agent: { id: "000", name: "wazuh-manager", ip: null },
        srcIp: null,
        user: null,
        location: "manager",
        fullLog: description,
      },
    ];
  });
  const start = (q.page - 1) * q.limit;
  return { source: "manager-fallback", total: alerts.length, alerts: alerts.slice(start, start + q.limit) };
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const q = parseQuery(
      request,
      schema.refine((v) => v.page * v.limit <= 10_000, "page exceeds the result window."),
    );
    return upstream({ alerts: [], total: 0 }, async () => {
      try {
        return await fromIndexer(q);
      } catch (error) {
        const filtered = q.agentId || q.ruleGroup;
        if (!(error instanceof IndexerError) || filtered) throw error;
        try {
          return await fromManager(q);
        } catch {
          throw error;
        }
      }
    });
  });
}
