import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildExecutiveReport,
  executiveReportToCsv,
} from "@/server/reports/executiveReportService";

const mocks = vi.hoisted(() => ({
  db: {
    socAlertEvent: { findMany: vi.fn() },
    socCase: { count: vi.fn() },
    socApprovalAction: { count: vi.fn() },
    assetProfile: { findMany: vi.fn() },
    organizationUnit: { findMany: vi.fn() },
    contract: { findMany: vi.fn() },
    softwareLicense: { findMany: vi.fn() },
    itTicket: { count: vi.fn(), findMany: vi.fn() },
  },
  listAgents: vi.fn(),
  getVulnerabilities: vi.fn(),
  getLatestStoredMetrics: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => mocks.db }));
vi.mock("@/server/soc/wazuhClient", () => ({ listAgents: mocks.listAgents }));
vi.mock("@/server/soc/vulnerabilityService", () => ({
  getVulnerabilities: mocks.getVulnerabilities,
}));
vi.mock("@/server/soc/metricsIngestService", () => ({
  getLatestStoredMetrics: mocks.getLatestStoredMetrics,
}));

const NOW = new Date("2026-12-29T03:00:00.000Z");

function seedDbMocks() {
  mocks.db.socAlertEvent.findMany.mockResolvedValue([
    { severity: "critical", outcome: "ON_CASE", occurredAt: new Date("2026-12-28T10:00:00Z") },
    { severity: "high", outcome: "RESOLVED_AUTO", occurredAt: new Date("2026-12-28T12:00:00Z") },
    { severity: "low", outcome: "DISMISSED_NOISE", occurredAt: new Date("2026-12-27T09:00:00Z") },
  ]);
  mocks.db.socCase.count
    .mockResolvedValueOnce(5) // createdInWindow
    .mockResolvedValueOnce(2) // openNow
    .mockResolvedValueOnce(3); // resolvedInWindow
  mocks.db.socApprovalAction.count.mockResolvedValue(1);
  mocks.db.assetProfile.findMany.mockResolvedValue([
    {
      status: "IN_USE",
      category: "Server",
      ownerId: "p1",
      orgUnitId: "org1",
      deviceInstanceId: "d1",
      purchaseCostVnd: 50_000_000,
      warrantyExpiry: new Date("2027-01-15T00:00:00Z"), // expiring within 60d
    },
    {
      status: "IN_STOCK",
      category: "Laptop",
      ownerId: null,
      orgUnitId: null,
      deviceInstanceId: null,
      purchaseCostVnd: 20_000_000,
      warrantyExpiry: new Date("2026-12-01T00:00:00Z"), // expired
    },
  ]);
  mocks.db.organizationUnit.findMany.mockResolvedValue([{ id: "org1", name: "IT Department" }]);
  mocks.db.contract.findMany.mockResolvedValue([
    {
      contractNumber: "C-001",
      title: "=HYPERLINK(\"https://evil.test\",\"Click\")",
      vendorName: "Vendor A",
      endDate: new Date("2027-01-20T00:00:00Z"),
      costVnd: 10_000_000,
    },
    {
      contractNumber: "C-002",
      title: "Legacy Support",
      vendorName: "Vendor B",
      endDate: new Date("2026-11-01T00:00:00Z"),
      costVnd: 5_000_000,
    },
  ]);
  mocks.db.softwareLicense.findMany.mockResolvedValue([
    {
      seatsTotal: 10,
      seatsUsed: 8,
      expiryDate: new Date("2027-01-10T00:00:00Z"),
      costVnd: 12_000_000,
    },
  ]);
  mocks.db.itTicket.count
    .mockResolvedValueOnce(6) // createdInWindow
    .mockResolvedValueOnce(4) // resolvedInWindow
    .mockResolvedValueOnce(2); // socAiCreatedInWindow
  mocks.db.itTicket.findMany.mockResolvedValue([
    { priority: "CRITICAL" },
    { priority: "HIGH" },
    { priority: "MEDIUM" },
  ]);
  mocks.getLatestStoredMetrics.mockResolvedValue(
    new Map([
      ["002", { cpu: 12.5, memory: 45.2, storage: 30, timestamp: "2026-12-29T02:59:00Z" }],
    ]),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  seedDbMocks();
});

describe("executiveReportService", () => {
  it("aggregates SOC and ITAM data across all sources", async () => {
    mocks.listAgents.mockResolvedValue([
      { id: "002", name: "ubwsrv-01-2224", status: "active" },
      { id: "003", name: "win-01", status: "disconnected" },
    ]);
    mocks.getVulnerabilities.mockResolvedValue({
      source: "indexer",
      total: 42,
      stats: { Critical: 3, High: 10, Medium: 20, Low: 9 },
      items: [
        {
          cve: "CVE-2026-1234",
          severity: "Critical",
          score: 9.8,
          packageName: "openssl",
          agentName: "ubwsrv-01-2224",
        },
      ],
    });

    const report = await buildExecutiveReport("30d", NOW);

    expect(report.period).toBe("30d");
    expect(report.soc.alerts.total).toBe(3);
    expect(report.soc.alerts.bySeverity).toEqual({ critical: 1, high: 1, medium: 0, low: 1 });
    expect(report.soc.cases).toEqual({
      createdInWindow: 5,
      openNow: 2,
      resolvedInWindow: 3,
      pendingApprovals: 1,
    });
    expect(report.soc.agents.available).toBe(true);
    expect(report.soc.agents.active).toBe(1);
    expect(report.soc.agents.disconnected).toBe(1);
    expect(report.soc.agents.hostTelemetry[0]).toMatchObject({
      agentId: "002",
      cpu: 12.5,
      memory: 45.2,
      storage: 30,
    });
    expect(report.soc.vulnerabilities.stats.Critical).toBe(3);
    expect(report.itam.assets).toMatchObject({
      total: 2,
      inUse: 1,
      unassigned: 1,
      linkedToDigitalTwin: 1,
      totalValueVnd: 70_000_000,
      warrantyExpiring60d: 1,
      warrantyExpired: 1,
    });
    expect(report.itam.contracts).toMatchObject({
      total: 2,
      active: 1,
      expiring60d: 1,
      expired: 1,
      totalCostVnd: 15_000_000,
    });
    expect(report.itam.licenses).toMatchObject({
      seatsTotal: 10,
      seatsUsed: 8,
      utilizationPct: 80,
      overAllocated: 0,
      expiring60d: 1,
      totalCostVnd: 12_000_000,
    });
    expect(report.itam.tickets).toMatchObject({
      createdInWindow: 6,
      openNow: 3,
      resolvedInWindow: 4,
      socAiCreatedInWindow: 2,
      byPriority: { CRITICAL: 1, HIGH: 1, MEDIUM: 1, LOW: 0 },
    });

    const csv = executiveReportToCsv(report);
    expect(csv).toContain("SOC Alerts,Total in window,3");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain(",=HYPERLINK");
  });

  it("degrades gracefully when Wazuh Manager and Indexer are offline", async () => {
    mocks.listAgents.mockRejectedValue(new Error("Manager unreachable"));
    mocks.getVulnerabilities.mockRejectedValue(new Error("Indexer timeout"));

    const report = await buildExecutiveReport("7d", NOW);

    expect(report.soc.agents.available).toBe(false);
    expect(report.soc.agents.error).toBe("Manager unreachable");
    expect(report.soc.vulnerabilities.available).toBe(false);
    expect(report.soc.vulnerabilities.error).toBe("Indexer timeout");
    expect(report.soc.alerts.total).toBe(3);
    expect(report.itam.assets.total).toBe(2);
  });
});
