import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { SEVERITY_RANGES } from "@/server/soc/alertStreamService";
import { FINDINGS_INDEX, indexerSearch, type Bucket } from "@/server/soc/indexerClient";

import { handle, parseQuery, upstream } from "../../system/_shared";

function mapWcsSeverity(key: string): "critical" | "high" | "medium" | "low" {
  const normalized = key.toLowerCase();
  if (normalized === "critical") return "critical";
  if (normalized === "high") return "high";
  if (normalized === "medium") return "medium";
  return "low";
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { days } = parseQuery(request, z.object({ days: z.enum(["7", "14", "30"]).default("7") }));
    const min = `now-${Number(days) - 1}d/d`;
    return upstream({ days: Number(days), trends: [] }, async () => {
      const response = await indexerSearch(FINDINGS_INDEX, {
        size: 0,
        query: { range: { "@timestamp": { gte: min, lte: "now" } } },
        aggs: {
          perDay: {
            date_histogram: {
              field: "@timestamp",
              calendar_interval: "1d",
              min_doc_count: 0,
              extended_bounds: { min, max: "now/d" },
            },
            aggs: {
              severity: {
                range: {
                  field: "rule.level",
                  ranges: Object.entries(SEVERITY_RANGES).map(([key, r]) => ({ key, from: r.gte, to: r.lt })),
                },
              },
              wcsSeverity: {
                terms: { field: "wazuh.rule.level", size: 10 },
              },
            },
          },
        },
      });
      const trends = (response.aggregations?.perDay?.buckets ?? []).map((day) => {
        const counts = { critical: 0, high: 0, medium: 0, low: 0 };
        const severity = (day.severity as { buckets?: Bucket[] } | undefined)?.buckets ?? [];
        for (const b of severity) {
          const k = String(b.key) as keyof typeof counts;
          if (k in counts) counts[k] += b.doc_count;
        }
        const wcsSeverity = (day.wcsSeverity as { buckets?: Bucket[] } | undefined)?.buckets ?? [];
        for (const b of wcsSeverity) {
          counts[mapWcsSeverity(String(b.key))] += b.doc_count;
        }
        return {
          date: day.key_as_string ?? new Date(Number(day.key)).toISOString(),
          total: day.doc_count,
          ...counts,
        };
      });
      return { days: Number(days), trends };
    });
  });
}
