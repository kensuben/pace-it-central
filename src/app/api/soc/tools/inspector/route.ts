import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { fetchRecentAlerts } from "@/server/soc/alertStreamService";
import { listAgents, wazuhFetch } from "@/server/soc/wazuhClient";

import { agentIdSchema, audit, handle, parseBody, upstream } from "../../system/_shared";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("search_agents"), query: z.string().max(100).default("") }),
  z.object({ action: z.literal("get_alerts"), limit: z.number().int().min(1).max(100).default(20) }),
  z.object({ action: z.literal("restart_agent"), agentId: agentIdSchema }),
  z.object({ action: z.literal("trigger_scan"), agentId: agentIdSchema }),
]);

export function POST(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const input = await parseBody(request, schema);
    if (input.action === "search_agents") {
      const needle = input.query.toLowerCase();
      return upstream({ agents: [] }, async () => ({
        agents: (await listAgents()).filter((a) => `${a.id} ${a.name} ${a.ip}`.toLowerCase().includes(needle)),
      }));
    }
    if (input.action === "get_alerts") {
      return upstream({ alerts: [], total: 0 }, () => fetchRecentAlerts(input.limit));
    }
    const user = await requireRole(["ADMIN"], request);
    const { action, agentId } = input;
    const path = action === "restart_agent" ? `/agents/${agentId}/restart` : `/syscheck?agents_list=${agentId}`;
    await wazuhFetch(path, { method: "PUT" });
    await audit(user, `soc.tool.${action}`, "WazuhAgent", agentId);
    return apiSuccess({ action, agentId, accepted: true });
  });
}
