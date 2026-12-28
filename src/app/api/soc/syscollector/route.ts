import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { getAgentMetrics, getAgentMetricsHistory } from "@/server/soc/syscollectorService";

import { agentIdSchema, handle, parseQuery, upstream } from "../system/_shared";

const schema = z.object({
  agentId: agentIdSchema.optional(),
  includeHistory: z.enum(["true", "false"]).optional(),
  range: z.enum(["15m", "1h", "6h", "12h", "24h"]).default("1h"),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { agentId, includeHistory, range } = parseQuery(request, schema);
    return upstream({ metrics: [], history: [] }, async () => {
      if (agentId && includeHistory === "true") {
        const [metrics, history] = await Promise.all([
          getAgentMetrics(agentId),
          getAgentMetricsHistory(agentId, range, 60),
        ]);
        return { metrics, history };
      }
      return { metrics: await getAgentMetrics(agentId) };
    });
  });
}
