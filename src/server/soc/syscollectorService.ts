import { readFile, statfs } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { isValidAgentId } from "@/lib/security";

import { buildAgentIdFilter } from "./alertStreamService";
import { EVENTS_INDEX, indexerSearch, INVENTORY_HARDWARE_INDEX } from "./indexerClient";
import { getLatestStoredMetrics, getStoredMetricsHistory } from "./metricsIngestService";
import {
  getWazuhManagerSettings,
  listAgents,
  mapWithConcurrency,
  wazuhFetch,
  type WazuhAgent,
  type WazuhList,
} from "./wazuhClient";

export const METRICS_RULE_IDS = ["100010", "100011", "100012", "100013", "100014", "100015", "100016"] as const;
const ALLOWED_RANGES = new Set(["15m", "1h", "6h", "12h", "24h"]);
const COHOSTED_HOSTS = new Set(["wazuh.manager", "localhost", "127.0.0.1", "::1"]);

export interface MetricsHistoryPoint {
  timestamp: string;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
}

export interface AgentMetrics {
  agentId: string;
  agentName: string | null;
  agentIp: string | null;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
  timestamp?: string | null;
  source: "collector" | "indexer" | "host" | "syscollector" | "unavailable";
}

type Values = Pick<AgentMetrics, "cpu" | "memory" | "storage">;
type TimedValues = Values & { timestamp: string | null };
type Raw = Partial<Record<keyof Values, string | number>>;
type MetricsHit = {
  "@timestamp"?: string;
  timestamp?: string;
  message?: string;
  full_log?: string;
  event?: { original?: string };
  agent?: { id?: string };
  wazuh?: { agent?: { id?: string } };
  data?: Raw & { soc_metrics?: Raw };
};

interface IndexedHardwareDoc {
  host?: {
    memory?: { total?: number; free?: number; usage?: number };
    cpu?: { cores?: number; name?: string; mhz?: number };
  };
}

function percent(value: unknown): number | null {
  const n = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
}

function parseSocMetricsText(text?: string): Raw | null {
  if (!text || !text.includes("SOC_METRICS")) return null;
  const match = /SOC_METRICS\s+(\{[\s\S]*\})/.exec(text);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Raw & { soc_metrics?: unknown };
    const nested =
      obj.soc_metrics && typeof obj.soc_metrics === "object" && !Array.isArray(obj.soc_metrics)
        ? (obj.soc_metrics as Raw)
        : {};
    return { ...nested, ...obj };
  } catch {
    return null;
  }
}

function extractMetrics(source: MetricsHit): Values {
  const fromText = parseSocMetricsText(source.message ?? source.event?.original ?? source.full_log);
  const data: Raw = { ...fromText, ...source.data?.soc_metrics, ...source.data };
  return {
    cpu: percent(data.cpu),
    memory: percent(data.memory),
    storage: percent(data.storage),
  };
}

function buildMetricsRuleFilter(): object {
  const ids = [...METRICS_RULE_IDS];
  return {
    bool: {
      should: [
        { terms: { "rule.id": ids } },
        { terms: { "wazuh.rule.id": ids } },
        { term: { "wazuh.protocol.location": "command_soc-metrics" } },
        { term: { "process.name": "pace-metrics" } },
        { term: { "event.dataset": "pace.soc_metrics" } },
      ],
      minimum_should_match: 1,
    },
  };
}

async function indexerMetrics(agentId?: string): Promise<Map<string, TimedValues>> {
  const found = new Map<string, TimedValues>();
  try {
    const filter: object[] = [
      buildMetricsRuleFilter(),
      { range: { "@timestamp": { gte: "now-24h" } } },
    ];
    if (agentId) filter.push(buildAgentIdFilter(agentId));
    const response = await indexerSearch<MetricsHit>(EVENTS_INDEX, {
      size: agentId ? 1 : 500,
      sort: [{ "@timestamp": "desc" }],
      query: { bool: { filter } },
    });
    for (const { _source } of response.hits?.hits ?? []) {
      const id = _source.wazuh?.agent?.id ?? _source.agent?.id;
      if (!id || found.has(id)) continue;
      const values = extractMetrics(_source);
      const timestamp = _source["@timestamp"] ?? _source.timestamp ?? null;
      found.set(id, { ...values, timestamp });
    }
  } catch {
    // Indexer unavailable: co-hosted host or Manager inventory is the fallback.
  }
  return found;
}

export async function getAgentMetricsHistory(
  agentId: string,
  range = "1h",
  limit = 60,
): Promise<MetricsHistoryPoint[]> {
  if (!isValidAgentId(agentId)) throw new Error("Invalid agent ID.");
  const safeRange = ALLOWED_RANGES.has(range) ? range : "1h";
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 60));
  const storedHistory = await getStoredMetricsHistory(agentId, safeRange, safeLimit);
  if (storedHistory.length > 0) return storedHistory;
  try {
    const response = await indexerSearch<MetricsHit>(EVENTS_INDEX, {
      size: safeLimit,
      sort: [{ "@timestamp": "desc" }],
      query: {
        bool: {
          filter: [
            buildMetricsRuleFilter(),
            buildAgentIdFilter(agentId),
            { range: { "@timestamp": { gte: `now-${safeRange}` } } },
          ],
        },
      },
    });
    const seen = new Set<string>();
    const points: MetricsHistoryPoint[] = [];
    for (const { _source } of response.hits?.hits ?? []) {
      const timestamp = _source["@timestamp"] ?? _source.timestamp;
      if (!timestamp || Number.isNaN(Date.parse(timestamp)) || seen.has(timestamp)) continue;
      const values = extractMetrics(_source);
      if (values.cpu === null && values.memory === null && values.storage === null) continue;
      seen.add(timestamp);
      points.push({ timestamp, ...values });
    }
    return points.reverse();
  } catch {
    return [];
  }
}

export interface LinuxCpuSample {
  total: number;
  idle: number;
}

let prevCpuSample: LinuxCpuSample | null = null;

export function resetLocalCpuSnapshot(): void {
  prevCpuSample = null;
}

export function parseLinuxCpuStat(text: string): LinuxCpuSample | null {
  const match = /^cpu\s+(.+)$/m.exec(text);
  if (!match) return null;
  const fields = match[1]
    .trim()
    .split(/\s+/)
    .slice(0, 8)
    .map((part) => Number(part));
  if (fields.length < 4 || fields.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const total = fields.reduce((sum, n) => sum + n, 0);
  const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
  return total > 0 ? { total, idle } : null;
}

export function parseLinuxMeminfo(text: string): number | null {
  const totalMatch = /^MemTotal:\s+(\d+)/m.exec(text);
  const availMatch = /^MemAvailable:\s+(\d+)/m.exec(text);
  if (!totalMatch || !availMatch) return null;
  const total = Number(totalMatch[1]);
  const available = Number(availMatch[1]);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(available)) return null;
  return percent(((total - available) / total) * 100);
}

async function isCoHostedManager(): Promise<boolean> {
  try {
    const settings = await getWazuhManagerSettings();
    if (!settings?.url) return false;
    const host = new URL(settings.url).hostname.toLowerCase();
    return COHOSTED_HOSTS.has(host);
  } catch {
    return false;
  }
}

async function readCoHostedManagerMetrics(): Promise<TimedValues | null> {
  if (process.platform !== "linux") return null;
  if (!(await isCoHostedManager())) return null;
  try {
    const [stat1Text, memText, fsStats] = await Promise.all([
      readFile("/proc/stat", "utf8"),
      readFile("/proc/meminfo", "utf8"),
      statfs("/"),
    ]);
    let sample1 = prevCpuSample;
    let sample2 = parseLinuxCpuStat(stat1Text);
    if (!sample1 && sample2) {
      sample1 = sample2;
      await delay(150);
      sample2 = parseLinuxCpuStat(await readFile("/proc/stat", "utf8"));
    }
    let cpu: number | null = null;
    if (sample1 && sample2 && sample2.total > sample1.total) {
      const totalDelta = sample2.total - sample1.total;
      const idleDelta = Math.max(0, sample2.idle - sample1.idle);
      cpu = percent(((totalDelta - idleDelta) / totalDelta) * 100);
    }
    if (sample2) prevCpuSample = sample2;

    const memory = parseLinuxMeminfo(memText);
    const freeBlocks = fsStats.bavail ?? fsStats.bfree;
    const storage =
      fsStats.blocks > 0 ? percent(((fsStats.blocks - freeBlocks) / fsStats.blocks) * 100) : null;

    if (cpu === null && memory === null && storage === null) return null;
    return { cpu, memory, storage, timestamp: new Date().toISOString() };
  } catch {
    return null;
  }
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
  return total && free !== undefined ? percent(((total - free) / total) * 100) : null;
}

async function indexedHardwareMetrics(agentId: string): Promise<TimedValues | null> {
  try {
    const response = await indexerSearch<IndexedHardwareDoc>(INVENTORY_HARDWARE_INDEX, {
      size: 1,
      query: buildAgentIdFilter(agentId),
    });
    const mem = response.hits?.hits?.[0]?._source?.host?.memory;
    if (!mem) return null;
    const rawUsage = typeof mem.usage === "number" && Number.isFinite(mem.usage) ? mem.usage : null;
    const normalizedUsage =
      rawUsage !== null ? percent(rawUsage <= 1 ? rawUsage * 100 : rawUsage) : null;
    const memory = normalizedUsage ?? usedPercent(mem.total, mem.free);
    if (memory === null) return null;
    return { cpu: null, memory, storage: null, timestamp: null };
  } catch {
    return null;
  }
}

async function inventoryMetrics(agentId: string): Promise<TimedValues> {
  const fromIndexerState = await indexedHardwareMetrics(agentId);
  if (fromIndexerState) return fromIndexerState;
  const os = await firstItem<Hardware>(`/syscollector/${agentId}/os`);
  const hw = await firstItem<Hardware>(`/syscollector/${agentId}/hardware`);
  const memory =
    percent(hw?.ram?.usage ?? hw?.ram_usage) ??
    usedPercent(hw?.ram?.total ?? hw?.ram_total ?? os?.ram_total, hw?.ram?.free ?? hw?.ram_free ?? os?.ram_free);
  // Inventory has no CPU utilisation; report it as unknown rather than inventing one.
  return { cpu: null, memory, storage: usedPercent(hw?.disk_total, hw?.disk_free), timestamp: null };
}

export async function getAgentMetrics(agentId?: string): Promise<AgentMetrics[]> {
  if (agentId !== undefined && !isValidAgentId(agentId)) throw new Error("Invalid agent ID.");
  const [stored, indexed] = await Promise.all([
    getLatestStoredMetrics(agentId),
    indexerMetrics(agentId),
  ]);
  let agents: WazuhAgent[];
  try {
    agents = await listAgents(agentId ? `agents_list=${agentId}` : "status=active&limit=50");
  } catch (error) {
    if (stored.size === 0 && indexed.size === 0) throw error;
    const ids = new Set([...stored.keys(), ...indexed.keys()]);
    agents = [...ids].map((id) => ({ id, name: "" }));
  }
  return mapWithConcurrency(
    agents.filter((a) => isValidAgentId(a.id)),
    5,
    async (agent) => {
      const fromCollector = stored.get(agent.id);
      if (fromCollector) {
        return {
          agentId: agent.id,
          agentName: agent.name || null,
          agentIp: agent.ip ?? null,
          ...fromCollector,
          source: "collector",
        };
      }
      const fromIndex = indexed.get(agent.id);
      if (fromIndex) {
        return {
          agentId: agent.id,
          agentName: agent.name || null,
          agentIp: agent.ip ?? null,
          ...fromIndex,
          source: "indexer",
        };
      }
      if (agent.id === "000") {
        const host = await readCoHostedManagerMetrics();
        if (host) {
          return {
            agentId: agent.id,
            agentName: agent.name || null,
            agentIp: agent.ip ?? null,
            ...host,
            source: "host",
          };
        }
      }
      const values = await inventoryMetrics(agent.id);
      const empty = values.cpu === null && values.memory === null && values.storage === null;
      return {
        agentId: agent.id,
        agentName: agent.name || null,
        agentIp: agent.ip ?? null,
        ...values,
        source: empty ? "unavailable" : "syscollector",
      };
    },
  );
}
