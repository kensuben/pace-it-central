import { requireAuth } from "@/server/auth";
import { AppError } from "@/server/errors";
import { buildAgentIdFilter } from "@/server/soc/alertStreamService";
import {
  indexerSearch,
  INVENTORY_HARDWARE_INDEX,
  INVENTORY_INTERFACES_INDEX,
  INVENTORY_PACKAGES_INDEX,
  INVENTORY_PORTS_INDEX,
  INVENTORY_SYSTEM_INDEX,
} from "@/server/soc/indexerClient";
import { getAgentMetrics } from "@/server/soc/syscollectorService";
import { listAgents, wazuhFetch, type WazuhList } from "@/server/soc/wazuhClient";

import { agentIdSchema, handle, upstream } from "../../system/_shared";

function settledItems<T>(result: PromiseSettledResult<WazuhList<T>>): T[] {
  return result.status === "fulfilled" ? (result.value.data?.affected_items ?? []) : [];
}

async function fallbackInventory(index: string, agentId: string, size: number): Promise<Record<string, unknown>[]> {
  try {
    const response = await indexerSearch<Record<string, unknown>>(index, {
      size,
      query: buildAgentIdFilter(agentId),
    });
    return (response.hits?.hits ?? []).map((hit) => hit._source);
  } catch {
    return [];
  }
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

        let hardware: Record<string, unknown> | null = settledItems(hwRes)[0] ?? null;
        let os: Record<string, unknown> | null = settledItems(osRes)[0] ?? null;
        let netaddr = settledItems(netRes);
        let ports = settledItems(portsRes);
        let packages = settledItems(pkgsRes);

        // Wazuh 5.0 stores syscollector inventory in wazuh-states-inventory-* indices.
        const [hwIdx, osIdx, netIdx, portsIdx, pkgsIdx] = await Promise.all([
          hardware ? Promise.resolve([]) : fallbackInventory(INVENTORY_HARDWARE_INDEX, agentId, 1),
          os ? Promise.resolve([]) : fallbackInventory(INVENTORY_SYSTEM_INDEX, agentId, 1),
          netaddr.length ? Promise.resolve([]) : fallbackInventory(INVENTORY_INTERFACES_INDEX, agentId, 20),
          ports.length ? Promise.resolve([]) : fallbackInventory(INVENTORY_PORTS_INDEX, agentId, 30),
          packages.length ? Promise.resolve([]) : fallbackInventory(INVENTORY_PACKAGES_INDEX, agentId, 30),
        ]);
        if (!hardware && hwIdx[0]) hardware = hwIdx[0];
        if (!os && osIdx[0]) os = osIdx[0];
        if (!netaddr.length) netaddr = netIdx;
        if (!ports.length) ports = portsIdx;
        if (!packages.length) packages = pkgsIdx;

        const agent = agentsRes.status === "fulfilled" ? (agentsRes.value[0] ?? null) : null;
        return {
          agent,
          hardware,
          os,
          netaddr,
          ports,
          packages,
          metrics: metricsRes.status === "fulfilled" ? (metricsRes.value[0] ?? null) : null,
        };
      },
    );
  });
}
