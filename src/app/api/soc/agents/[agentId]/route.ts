import { requireAuth } from "@/server/auth";
import { AppError } from "@/server/errors";
import { getAgentMetrics } from "@/server/soc/syscollectorService";
import { listAgents, wazuhFetch, type WazuhList } from "@/server/soc/wazuhClient";

import { agentIdSchema, handle, upstream } from "../../system/_shared";

function settledItems<T>(result: PromiseSettledResult<WazuhList<T>>): T[] {
  return result.status === "fulfilled" ? (result.value.data?.affected_items ?? []) : [];
}

export function GET(
  request: Request,
  context: { params: Promise<{ agentId: string }> },
) {
  return handle(async () => {
    await requireAuth(request);
    const { agentId: rawId } = await context.params;
    const parsed = agentIdSchema.safeParse(rawId);
    if (!parsed.success) {
      throw new AppError("INVALID_AGENT_ID", "Invalid agent ID.", 400);
    }
    const agentId = parsed.data;

    return upstream(
      { agent: null, hardware: null, os: null, netaddr: [], ports: [], packages: [], metrics: null },
      async () => {
        const [agentsRes, hwRes, osRes, netRes, portsRes, pkgsRes, metricsRes] =
          await Promise.allSettled([
            listAgents(`agents_list=${encodeURIComponent(agentId)}`),
            wazuhFetch<WazuhList>(`/syscollector/${encodeURIComponent(agentId)}/hardware`),
            wazuhFetch<WazuhList>(`/syscollector/${encodeURIComponent(agentId)}/os`),
            wazuhFetch<WazuhList>(`/syscollector/${encodeURIComponent(agentId)}/netaddr?limit=20`),
            wazuhFetch<WazuhList>(`/syscollector/${encodeURIComponent(agentId)}/ports?limit=30`),
            wazuhFetch<WazuhList>(`/syscollector/${encodeURIComponent(agentId)}/packages?limit=30`),
            getAgentMetrics(agentId),
          ]);

        const agent = agentsRes.status === "fulfilled" ? (agentsRes.value[0] ?? null) : null;
        return {
          agent,
          hardware: settledItems(hwRes)[0] ?? null,
          os: settledItems(osRes)[0] ?? null,
          netaddr: settledItems(netRes),
          ports: settledItems(portsRes),
          packages: settledItems(pkgsRes),
          metrics: metricsRes.status === "fulfilled" ? (metricsRes.value[0] ?? null) : null,
        };
      },
    );
  });
}
