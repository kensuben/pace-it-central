import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { SEVERITY_RANGES } from "@/server/soc/alertStreamService";
import { ALERT_INDEX, indexerSearch, type Bucket } from "@/server/soc/indexerClient";

import { handle, parseQuery, upstream } from "../../system/_shared";

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { days } = parseQuery(request, z.object({ days: z.enum(["7", "14", "30"]).default("7") }));
    const min = `now-${Number(days) - 1}d/d`;
    return upstream({ days: Number(days), trends: [] }, async () => {
      const response = await indexerSearch(ALERT_INDEX, {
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
            },
          },
        },
      });
      const trends = (response.aggregations?.perDay?.buckets ?? []).map((day) => {
        const severity = (day.severity as { buckets?: Bucket[] } | undefined)?.buckets ?? [];
        return {
          date: day.key_as_string ?? new Date(Number(day.key)).toISOString(),
          total: day.doc_count,
          ...Object.fromEntries(severity.map((b) => [String(b.key), b.doc_count])),
        };
      });
      return { days: Number(days), trends };
    });
  });
}
