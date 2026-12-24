import { isValidAgentId } from "@/lib/security";

import { ALERT_INDEX, indexerSearch } from "./indexerClient";
import { listAgents, mapWithConcurrency, wazuhFetch, type WazuhAgent, type WazuhList } from "./wazuhClient";

export interface AgentMetrics {
  agentId: string;
  agentName: string | null;
  agentIp: string | null;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
  source: "indexer" | "syscollector" | "unavailable";
}

type Values = Pick<AgentMetrics, "cpu" | "memory" | "storage">;
type Raw = Partial<Record<keyof Values, string | number>>;

function percent(value: unknown): number | null {
  const n = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

async function indexerMetrics(agentId?: string): Promise<Map<string, Values>> {
  const found = new Map<string, Values>();
  try {
    const filter: object[] = [{ term: { "rule.id": "100010" } }, { range: { "@timestamp": { gte: "now-24h" } } }];
    if (agentId) filter.push({ term: { "agent.id": agentId } });
    const response = await indexerSearch<{ agent?: { id?: string }; data?: Raw & { soc_metrics?: Raw } }>(ALERT_INDEX, {
      size: agentId ? 1 : 500,
      sort: [{ "@timestamp": "desc" }],
      query: { bool: { filter } },
    });
    for (const { _source } of response.hits?.hits ?? []) {
      const id = _source.agent?.id;
      if (!id || found.has(id)) continue;
      const data: Raw = { ..._source.data?.soc_metrics, ..._source.data };
      found.set(id, { cpu: percent(data.cpu), memory: percent(data.memory), storage: percent(data.storage) });
    }
  } catch {
    // Indexer unavailable: the Manager inventory below is the fallback.
  }
  return found;
}

interface Hardware {
  ram?: { total?: number; free?: number; usage?: number };
  ram_total?: number;
  ram_free?: number;
  ram_usage?: number;
  disk_total?: number;
  disk_free?: number;
}

async function firstItem<T>(path: string): Promise<T | null> {
  try {
    return (await wazuhFetch<WazuhList<T>>(path)).data?.affected_items?.[0] ?? null;
  } catch {
    return null;
  }
}

function usedPercent(total?: number, free?: number): number | null {
  return total && free !== undefined ? percent(Math.round(((total - free) / total) * 100)) : null;
}

async function inventoryMetrics(agentId: string): Promise<Values> {
  const os = await firstItem<Hardware>(`/syscollector/${agentId}/os`);
  const hw = await firstItem<Hardware>(`/syscollector/${agentId}/hardware`);
  const memory =
    percent(hw?.ram?.usage ?? hw?.ram_usage) ??
    usedPercent(hw?.ram?.total ?? hw?.ram_total ?? os?.ram_total, hw?.ram?.free ?? hw?.ram_free ?? os?.ram_free);
  // Inventory has no CPU utilisation; report it as unknown rather than inventing one.
  return { cpu: null, memory, storage: usedPercent(hw?.disk_total, hw?.disk_free) };
}

export async function getAgentMetrics(agentId?: string): Promise<AgentMetrics[]> {
  if (agentId !== undefined && !isValidAgentId(agentId)) throw new Error("Invalid agent ID.");
  const indexed = await indexerMetrics(agentId);
  let agents: WazuhAgent[];
  try {
    agents = await listAgents(agentId ? `agents_list=${agentId}` : "status=active&limit=50");
  } catch (error) {
    if (indexed.size === 0) throw error;
    agents = [...indexed.keys()].map((id) => ({ id, name: "" }));
  }
  return mapWithConcurrency(
    agents.filter((a) => isValidAgentId(a.id)),
    5,
    async (agent) => {
      const fromIndex = indexed.get(agent.id);
      const values = fromIndex ?? (await inventoryMetrics(agent.id));
      const empty = values.cpu === null && values.memory === null && values.storage === null;
      return {
        agentId: agent.id,
        agentName: agent.name || null,
        agentIp: agent.ip ?? null,
        ...values,
        source: empty ? "unavailable" : fromIndex ? "indexer" : "syscollector",
      };
    },
  );
}
