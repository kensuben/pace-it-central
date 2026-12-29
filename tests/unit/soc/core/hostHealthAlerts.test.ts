import { beforeEach, describe, expect, it, vi } from "vitest";

const notifyAlertMock = vi.fn();
const findManyMock = vi.fn();
const loadIntegrationMock = vi.fn();

vi.mock("@/server/soc/notifierService", () => ({
  notifyAlert: (...args: unknown[]) => notifyAlertMock(...args),
}));

vi.mock("@/server/soc/wazuhClient", () => ({
  loadIntegration: (...args: unknown[]) => loadIntegrationMock(...args),
}));

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    socAgentMetric: {
      findMany: (...args: unknown[]) => findManyMock(...args),
    },
  }),
}));

import {
  checkStaleHostMetrics,
  evaluateMetricSampleThresholds,
  resetThresholdConfigCache,
} from "@/server/soc/hostHealthAlertService";

describe("hostHealthAlertService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetThresholdConfigCache();
    loadIntegrationMock.mockResolvedValue(null);
    notifyAlertMock.mockResolvedValue({ suppressed: false, results: [] });
  });

  it("triggers warning and critical notifications for breached CPU, memory, and disk thresholds", async () => {
    const normal = await evaluateMetricSampleThresholds({
      agentId: "002",
      agentName: "ubwsrv-01-2224",
      cpu: 25,
      memory: 40,
      storage: 50,
    });
    expect(normal.triggered).toEqual([]);
    expect(notifyAlertMock).not.toHaveBeenCalled();

    const breached = await evaluateMetricSampleThresholds({
      agentId: "002",
      agentName: "ubwsrv-01-2224",
      cpu: 96.5,
      memory: 88,
      storage: 95,
    });
    expect(breached.triggered).toEqual([
      { metric: "cpu", severity: "critical", ruleId: "100012", value: 96.5 },
      { metric: "memory", severity: "warning", ruleId: "100013", value: 88 },
      { metric: "storage", severity: "critical", ruleId: "100016", value: 95 },
    ]);
    expect(notifyAlertMock).toHaveBeenCalledTimes(3);
  });

  it("swallows notification failures safely", async () => {
    notifyAlertMock.mockRejectedValueOnce(new Error("smtp down"));
    const res = await evaluateMetricSampleThresholds({
      agentId: "002",
      cpu: 99,
      memory: 10,
      storage: 10,
    });
    expect(res.triggered).toHaveLength(1);
  });

  it("alerts on hosts silent beyond SOC_HOST_OFFLINE_MIN while ignoring fresh hosts", async () => {
    const now = new Date("2026-12-29T02:00:00Z");
    findManyMock.mockResolvedValueOnce([
      {
        agentId: "002",
        agentName: "ubwsrv-01-2224",
        hostname: "ubtsrvweb01",
        sampledAt: new Date("2026-12-29T01:59:00Z"), // 1m ago (fresh)
      },
      {
        agentId: "003",
        agentName: "cloud175",
        hostname: "cloud175",
        sampledAt: new Date("2026-12-29T01:48:00Z"), // 12m ago (stale)
      },
    ]);

    const res = await checkStaleHostMetrics(now);
    expect(res).toEqual({ checked: 2, alerted: 1 });
    expect(notifyAlertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ruleId: "100017",
        level: 10,
        agentName: "cloud175",
      }),
    );
  });

  it("applies thresholds saved in /admin/settings IntegrationConfig", async () => {
    loadIntegrationMock.mockResolvedValueOnce({
      config: { cpuWarning: 70, memoryWarning: 65, diskCritical: 80 },
      secrets: {},
    });

    const res = await evaluateMetricSampleThresholds({
      agentId: "002",
      agentName: "ubwsrv-01-2224",
      cpu: 72,
      memory: 68,
      storage: 82,
    });
    expect(res.triggered).toEqual([
      { metric: "cpu", severity: "warning", ruleId: "100011", value: 72 },
      { metric: "memory", severity: "warning", ruleId: "100013", value: 68 },
      { metric: "storage", severity: "critical", ruleId: "100016", value: 82 },
    ]);
  });
});
