import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { getAgentMetrics } from "@/server/soc/syscollectorService";

import { agentIdSchema, handle, parseQuery, upstream } from "../system/_shared";

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { agentId } = parseQuery(request, z.object({ agentId: agentIdSchema.optional() }));
    return upstream({ metrics: [] }, async () => ({ metrics: await getAgentMetrics(agentId) }));
  });
}
