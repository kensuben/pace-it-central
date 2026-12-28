import { z } from "zod";

import { requireAuth } from "@/server/auth";
import {
  buildAgentIdFilter,
  buildAgentNameFilter,
  buildLogLevelFilter,
  logLevelFromRule,
  normalizeAlert,
  type RawAlert,
} from "@/server/soc/alertStreamService";
import { EVENTS_INDEX, indexerSearch, totalHits } from "@/server/soc/indexerClient";

import { agentIdSchema, handle, parseQuery, timeRangeSchema, upstream } from "../system/_shared";

const schema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  page: z.coerce.number().int().min(1).max(200).default(1),
  level: z.enum(["all", "error", "warn", "info", "debug"]).default("all"),
  source: z.string().max(100).optional(),
  search: z.string().max(200).optional(),
  timeRange: timeRangeSchema,
  agentId: agentIdSchema.optional(),
  agent: z.string().max(128).optional(),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const q = parseQuery(request, schema);
    const filter: object[] = [{ range: { "@timestamp": { gte: `now-${q.timeRange}`, lte: "now" } } }];
    if (q.level !== "all") filter.push(buildLogLevelFilter(q.level));
    if (q.agentId) filter.push(buildAgentIdFilter(q.agentId));
    if (q.agent) {
      if (/^\d{1,8}$/.test(q.agent)) {
        filter.push({
          bool: {
            should: [
              { term: { "agent.id": q.agent } },
              { term: { "wazuh.agent.id": q.agent } },
              { term: { "agent.name": q.agent } },
              { term: { "wazuh.agent.name": q.agent } },
            ],
            minimum_should_match: 1,
          },
        });
      } else {
        filter.push(buildAgentNameFilter(q.agent));
      }
    }
    if (q.source && q.source !== "all") {
      const fields = [
        "rule.groups",
        "wazuh.rule.groups",
        "decoder.name",
        "predecoder.program_name",
        "event.module",
        "event.category",
      ];
      filter.push({
        bool: { should: fields.map((field) => ({ match: { [field]: q.source } })), minimum_should_match: 1 },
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
    const from = Math.min((q.page - 1) * q.limit, Math.max(0, 10_000 - q.limit));
    const base = {
      from,
      size: q.limit,
      track_total_hits: true,
      sort: [{ "@timestamp": "desc" }],
      query: { bool: { filter, must } },
    };

    return upstream({ logs: [], sources: [], total: 0, page: q.page, limit: q.limit }, async () => {
      const response = await indexerSearch<RawAlert>(
        EVENTS_INDEX,
        {
          ...base,
          aggs: {
            decoders: { terms: { field: "decoder.name", size: 50 } },
            groups: { terms: { field: "rule.groups", size: 50 } },
            wcsModules: { terms: { field: "event.module", size: 50 } },
            wcsCategories: { terms: { field: "event.category", size: 50 } },
            wcsGroups: { terms: { field: "wazuh.rule.groups", size: 50 } },
          },
        },
        { fallbackBodyWithoutAggs: base },
      );
      const logs = (response.hits?.hits ?? []).map((hit) => {
        const alert = normalizeAlert(hit);
        const src = hit._source;
        return {
          id: alert.id,
          timestamp: alert.timestamp,
          level: logLevelFromRule(alert.rule.level),
          source:
            alert.rule.groups[0] ??
            src.event?.module ??
            src.decoder?.name ??
            src.predecoder?.program_name ??
            "wazuh",
          agent: alert.agent.name,
          agentIp: alert.agent.ip,
          srcIp: alert.srcIp,
          user: alert.user,
          message: alert.rule.description,
          fullLog: alert.fullLog,
          ruleId: alert.rule.id,
          ruleLevel: alert.rule.level,
        };
      });
      const buckets = [
        ...(response.aggregations?.decoders?.buckets ?? []),
        ...(response.aggregations?.groups?.buckets ?? []),
        ...(response.aggregations?.wcsModules?.buckets ?? []),
        ...(response.aggregations?.wcsCategories?.buckets ?? []),
        ...(response.aggregations?.wcsGroups?.buckets ?? []),
      ];
      const sources = [...new Set([...buckets.map((b) => String(b.key)), ...logs.map((l) => l.source)])].sort();
      return { source: "wazuh-indexer", total: totalHits(response), page: q.page, limit: q.limit, sources, logs };
    });
  });
}
