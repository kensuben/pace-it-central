import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { listAgents, wazuhFetch } from "@/server/soc/wazuhClient";

import { agentIdSchema, audit, handle, parseBody, parseQuery, upstream } from "../system/_shared";

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { agentId } = parseQuery(request, z.object({ agentId: agentIdSchema.optional() }));
    return upstream({ agents: [] }, async () => ({
      agents: await listAgents(agentId ? `agents_list=${agentId}` : "limit=500"),
    }));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const body = z.object({ action: z.literal("restart").default("restart"), agentId: agentIdSchema });
    const { agentId } = await parseBody(request, body);
    await wazuhFetch(`/agents/${agentId}/restart`, { method: "PUT" });
    await audit(user, "soc.agent.restart", "WazuhAgent", agentId);
    return apiSuccess({ agentId, restarted: true });
  });
}
