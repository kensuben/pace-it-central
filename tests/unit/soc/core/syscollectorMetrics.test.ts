import { beforeEach, describe, expect, it, vi } from "vitest";

const indexerSearchMock = vi.fn();
const listAgentsMock = vi.fn();
const wazuhFetchMock = vi.fn();
const getWazuhManagerSettingsMock = vi.fn();
const getLatestStoredMetricsMock = vi.fn();
const getStoredMetricsHistoryMock = vi.fn();

vi.mock("@/server/soc/metricsIngestService", () => ({
  getLatestStoredMetrics: (...args: unknown[]) => getLatestStoredMetricsMock(...args),
  getStoredMetricsHistory: (...args: unknown[]) => getStoredMetricsHistoryMock(...args),
}));

vi.mock("@/server/soc/indexerClient", () => ({
  ALERT_INDEX: "wazuh-findings-v5-*,wazuh-alerts-*",
  EVENTS_INDEX: "wazuh-events-v5-*,wazuh-findings-v5-*,wazuh-alerts-*",
  INVENTORY_HARDWARE_INDEX: "wazuh-states-inventory-hardware*",
  indexerSearch: (...args: unknown[]) => indexerSearchMock(...args),
}));

vi.mock("@/server/soc/wazuhClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/soc/wazuhClient")>();
  return {
    ...original,
    listAgents: (...args: unknown[]) => listAgentsMock(...args),
    wazuhFetch: (...args: unknown[]) => wazuhFetchMock(...args),
    getWazuhManagerSettings: (...args: unknown[]) => getWazuhManagerSettingsMock(...args),
  };
});

import {
  getAgentMetrics,
  getAgentMetricsHistory,
  METRICS_RULE_IDS,
  parseLinuxCpuStat,
  parseLinuxMeminfo,
} from "@/server/soc/syscollectorService";

describe("Linux host metric parsers", () => {
  it("parses /proc/stat CPU totals and idle+iowait", () => {
    const stat = "cpu  100 20 30 500 40 5 5 0 0 0\ncpu0 50 10 15 250 20 2 3 0 0 0\n";
    expect(parseLinuxCpuStat(stat)).toEqual({ total: 700, idle: 540 });
    expect(parseLinuxCpuStat("intr 1234\n")).toBeNull();
  });

  it("parses /proc/meminfo used percentage", () => {
    const mem = "MemTotal:       16000000 kB\nMemFree:         2000000 kB\nMemAvailable:    4000000 kB\n";
    expect(parseLinuxMeminfo(mem)).toBe(75);
    expect(parseLinuxMeminfo("MemFree: 1000 kB\n")).toBeNull();
  });
});

describe("syscollectorService metrics", () => {
  beforeEach(() => {
    indexerSearchMock.mockReset();
    listAgentsMock.mockReset();
    wazuhFetchMock.mockReset();
    getWazuhManagerSettingsMock.mockReset().mockResolvedValue(null);
    getLatestStoredMetricsMock.mockReset().mockResolvedValue(new Map());
    getStoredMetricsHistoryMock.mockReset().mockResolvedValue([]);
  });

  it("queries all METRICS_RULE_IDS (100010-100016) across 5.0/4.x indices and returns nested soc_metrics", async () => {
    indexerSearchMock.mockResolvedValueOnce({
      hits: {
        hits: [
          {
            _source: {
              "@timestamp": "2026-12-28T03:00:00Z",
              wazuh: { agent: { id: "001" } },
              data: {
                soc_metrics: { cpu: 97.4, memory: 62.5, storage: 48 },
              },
            },
          },
        ],
      },
    });
    listAgentsMock.mockResolvedValueOnce([{ id: "001", name: "ubwsrv-01-2224", ip: "192.168.250.24" }]);

    const [metric] = await getAgentMetrics("001");
    expect(indexerSearchMock).toHaveBeenCalledWith(
      "wazuh-events-v5-*,wazuh-findings-v5-*,wazuh-alerts-*",
      expect.objectContaining({
        query: {
          bool: {
            filter: expect.arrayContaining([
              {
                bool: {
                  should: [
                    { terms: { "rule.id": [...METRICS_RULE_IDS] } },
                    { terms: { "wazuh.rule.id": [...METRICS_RULE_IDS] } },
                    { term: { "wazuh.protocol.location": "command_soc-metrics" } },
                    { term: { "process.name": "pace-metrics" } },
                    { term: { "event.dataset": "pace.soc_metrics" } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ]),
          },
        },
      }),
    );
    expect(metric).toEqual({
      agentId: "001",
      agentName: "ubwsrv-01-2224",
      agentIp: "192.168.250.24",
      cpu: 97.4,
      memory: 62.5,
      storage: 48,
      timestamp: "2026-12-28T03:00:00Z",
      source: "indexer",
    });
  });

  it("reads Wazuh 5.0 host.memory.usage ratio (0..1) from wazuh-states-inventory-hardware*", async () => {
    indexerSearchMock
      .mockResolvedValueOnce({ hits: { hits: [] } })
      .mockResolvedValueOnce({
        hits: { hits: [{ _source: { host: { memory: { usage: 0.42 } } } }] },
      });
    listAgentsMock.mockResolvedValueOnce([{ id: "003", name: "v5-host", ip: "192.168.250.30" }]);

    const [metric] = await getAgentMetrics("003");
    expect(metric).toEqual({
      agentId: "003",
      agentName: "v5-host",
      agentIp: "192.168.250.30",
      cpu: null,
      memory: 42,
      storage: null,
      timestamp: null,
      source: "syscollector",
    });
  });

  it("falls back to Manager Syscollector RAM usage when Indexer has no hits", async () => {
    indexerSearchMock
      .mockResolvedValueOnce({ hits: { hits: [] } })
      .mockResolvedValueOnce({ hits: { hits: [] } });
    listAgentsMock.mockResolvedValueOnce([{ id: "002", name: "ubwsrv-02-2225", ip: "192.168.250.25" }]);
    wazuhFetchMock
      .mockResolvedValueOnce({ data: { affected_items: [{}] } })
      .mockResolvedValueOnce({ data: { affected_items: [{ ram: { usage: 28 } }] } });

    const [metric] = await getAgentMetrics("002");
    expect(metric).toEqual({
      agentId: "002",
      agentName: "ubwsrv-02-2225",
      agentIp: "192.168.250.25",
      cpu: null,
      memory: 28,
      storage: null,
      timestamp: null,
      source: "syscollector",
    });
  });

  it("returns chronological deduplicated history and filters invalid entries", async () => {
    indexerSearchMock.mockResolvedValueOnce({
      hits: {
        hits: [
          {
            _source: {
              "@timestamp": "2026-12-28T03:02:00Z",
              data: { soc_metrics: { cpu: 25, memory: 42, storage: 50 } },
            },
          },
          {
            _source: {
              "@timestamp": "2026-12-28T03:02:00Z",
              data: { soc_metrics: { cpu: 99, memory: 99, storage: 99 } },
            },
          },
          {
            _source: {
              "@timestamp": "2026-12-28T03:01:30Z",
              data: {},
            },
          },
          {
            _source: {
              "@timestamp": "not-a-date",
              data: { soc_metrics: { cpu: 10, memory: 10, storage: 10 } },
            },
          },
          {
            _source: {
              "@timestamp": "2026-12-28T03:01:00Z",
              data: { soc_metrics: { cpu: 18, memory: 40, storage: 50 } },
            },
          },
        ],
      },
    });

    const history = await getAgentMetricsHistory("001", "1h", 60);
    expect(history).toEqual([
      { timestamp: "2026-12-28T03:01:00Z", cpu: 18, memory: 40, storage: 50 },
      { timestamp: "2026-12-28T03:02:00Z", cpu: 25, memory: 42, storage: 50 },
    ]);
  });

  it("parses SOC_METRICS JSON lines from message and event.original for Wazuh 5.0 events without data", async () => {
    indexerSearchMock.mockResolvedValueOnce({
      hits: {
        hits: [
          {
            _source: {
              "@timestamp": "2026-12-28T07:15:00Z",
              wazuh: { agent: { id: "001" } },
              message:
                'SOC_METRICS {"soc_metrics":{"hostname":"ubtsrvweb01","cpu":12.3,"memory":45.6,"storage":31}}',
            },
          },
        ],
      },
    });
    listAgentsMock.mockResolvedValueOnce([{ id: "001", name: "ubwsrv01-2224", ip: "192.168.250.24" }]);

    const [metric] = await getAgentMetrics("001");
    expect(metric).toEqual({
      agentId: "001",
      agentName: "ubwsrv01-2224",
      agentIp: "192.168.250.24",
      cpu: 12.3,
      memory: 45.6,
      storage: 31,
      timestamp: "2026-12-28T07:15:00Z",
      source: "indexer",
    });

    indexerSearchMock.mockResolvedValueOnce({
      hits: {
        hits: [
          {
            _source: {
              "@timestamp": "2026-12-28T07:16:00Z",
              event: {
                original: 'SOC_METRICS {"soc_metrics":{"cpu":20.5,"memory":47.1,"storage":31}}',
              },
            },
          },
          {
            _source: {
              "@timestamp": "2026-12-28T07:15:30Z",
              event: {
                original: "SOC_METRICS {not valid json",
              },
            },
          },
          {
            _source: {
              "@timestamp": "2026-12-28T07:15:00Z",
              message: 'SOC_METRICS {"cpu":14,"memory":44,"storage":30}',
            },
          },
        ],
      },
    });

    const history = await getAgentMetricsHistory("001", "1h", 60);
    expect(history).toEqual([
      { timestamp: "2026-12-28T07:15:00Z", cpu: 14, memory: 44, storage: 30 },
      { timestamp: "2026-12-28T07:16:00Z", cpu: 20.5, memory: 47.1, storage: 31 },
    ]);
  });

  it("prefers direct collector metrics stored in PostgreSQL over Indexer and Syscollector", async () => {
    getLatestStoredMetricsMock.mockResolvedValueOnce(
      new Map([
        [
          "002",
          {
            cpu: 3.1,
            memory: 11.8,
            storage: 26,
            timestamp: "2026-12-28T08:40:00Z",
          },
        ],
      ]),
    );
    getStoredMetricsHistoryMock.mockResolvedValueOnce([
      { timestamp: "2026-12-28T08:39:00Z", cpu: 2.5, memory: 11.6, storage: 26 },
      { timestamp: "2026-12-28T08:40:00Z", cpu: 3.1, memory: 11.8, storage: 26 },
    ]);
    indexerSearchMock.mockResolvedValueOnce({ hits: { hits: [] } });
    listAgentsMock.mockResolvedValueOnce([{ id: "002", name: "ubwsrv-01-2224", ip: "192.168.250.24" }]);

    const [metric] = await getAgentMetrics("002");
    expect(metric).toEqual({
      agentId: "002",
      agentName: "ubwsrv-01-2224",
      agentIp: "192.168.250.24",
      cpu: 3.1,
      memory: 11.8,
      storage: 26,
      timestamp: "2026-12-28T08:40:00Z",
      source: "collector",
    });

    const history = await getAgentMetricsHistory("002", "1h", 60);
    expect(history).toEqual([
      { timestamp: "2026-12-28T08:39:00Z", cpu: 2.5, memory: 11.6, storage: 26 },
      { timestamp: "2026-12-28T08:40:00Z", cpu: 3.1, memory: 11.8, storage: 26 },
    ]);
  });
});
