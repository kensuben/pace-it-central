import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAuthMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth", () => ({
  requireAuth: (...args: unknown[]) => requireAuthMock(...args),
}));

const db = vi.hoisted(() => ({
  socCase: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  socAlertEvent: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
  },
  socApprovalAction: {
    findMany: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
  },
  auditLog: {
    findMany: vi.fn(),
    create: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
  },
  deviceInstance: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  physicalLink: {
    findMany: vi.fn(),
  },
  assetProfile: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  itTicket: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

import { GET as badgesGet } from "@/app/api/navigation/badges/route";
import { GET as searchGet } from "@/app/api/search/route";
import { GET as handoverGet } from "@/app/api/soc/handover/route";
import {
  bulkUpdateCases,
  computeSocOperationalKpis,
  getCase,
  listPendingApprovals,
} from "@/server/soc/caseService";

beforeEach(() => {
  vi.resetAllMocks();
  requireAuthMock.mockResolvedValue({ id: "u-1", role: "ADMIN", username: "admin" });
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("SOC operational services & routes", () => {
  it("bulk-updates multiple cases and writes an audit log", async () => {
    db.user.findUnique.mockResolvedValue({ id: "u-2", isActive: true, role: "SOC_ANALYST" });
    db.socCase.findMany.mockResolvedValue([
      { id: "c-1", status: "OPEN" },
      { id: "c-2", status: "INVESTIGATING" },
    ]);
    db.socCase.update.mockResolvedValue({});
    db.socAlertEvent.updateMany.mockResolvedValue({ count: 2 });
    db.socApprovalAction.updateMany.mockResolvedValue({ count: 0 });
    db.auditLog.create.mockResolvedValue({});

    const res = await bulkUpdateCases(
      { caseIds: ["c-1", "c-2", "c-1"], status: "RESOLVED", assignedToId: "u-2" },
      { id: "u-1", username: "admin" },
    );
    expect(res).toEqual({ requested: 2, updated: 2, skipped: [] });
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("lists pending approvals and computes MTTA/MTTR/SLA KPIs", async () => {
    db.socApprovalAction.findMany.mockResolvedValue([{ id: "ap-1" }]);
    await expect(listPendingApprovals()).resolves.toEqual([{ id: "ap-1" }]);

    const now = new Date("2026-12-29T12:00:00Z");
    db.socCase.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    db.socCase.findMany.mockResolvedValue([
      {
        createdAt: new Date("2026-12-29T10:00:00Z"),
        resolvedAt: new Date("2026-12-29T11:00:00Z"),
      },
    ]);
    db.socAlertEvent.groupBy.mockResolvedValue([
      { outcome: "DISMISSED_NOISE", _count: { _all: 6 } },
      { outcome: "NEEDS_YOU", _count: { _all: 2 } },
      { outcome: "WAITING_TRIAGE", _count: { _all: 2 } },
    ]);
    db.socAlertEvent.findMany.mockResolvedValue([
      {
        createdAt: new Date("2026-12-29T11:58:00Z"),
        triagedAt: new Date("2026-12-29T12:00:00Z"),
      },
    ]);

    const kpis = await computeSocOperationalKpis(now);
    expect(kpis).toEqual({
      mttaMinutes: 2,
      mttrMinutes: 60,
      slaBreachedCount: 2,
      slaDueSoonCount: 1,
      autoTriageRatePct: 80,
      noiseReductionPct: 60,
    });
  });

  it("enriches getCase with Digital Twin blastRadius neighbors and same-rack devices", async () => {
    db.socCase.findUnique.mockResolvedValue({
      id: "c-1",
      caseNumber: 1,
      deviceInstanceId: "dev-1",
      assetProfileId: null,
      ticketId: null,
      alerts: [],
      runs: [],
      approvals: [],
    });
    db.deviceInstance.findUnique.mockResolvedValue({
      id: "dev-1",
      displayName: "Core FW",
      hostname: "fw-01",
      rackId: "rack-b2-1",
    });
    db.auditLog.findMany.mockResolvedValue([]);
    db.physicalLink.findMany.mockResolvedValue([
      {
        sourcePort: { device: { id: "dev-1", displayName: "Core FW", hostname: "fw-01", managementIp: "10.0.0.1" } },
        targetPort: { device: { id: "dev-2", displayName: "SW-B2", hostname: "sw-b2", managementIp: "10.0.0.2" } },
      },
    ]);
    db.deviceInstance.findMany.mockResolvedValue([
      { id: "dev-3", displayName: "NAS-01", hostname: "nas-01", managementIp: "10.0.0.10" },
    ]);

    const detail = await getCase("c-1");
    expect(detail.blastRadius).toEqual({
      linkedNeighbors: [{ id: "dev-2", displayName: "SW-B2", hostname: "sw-b2", managementIp: "10.0.0.2" }],
      sameRackDevices: [{ id: "dev-3", displayName: "NAS-01", hostname: "nas-01", managementIp: "10.0.0.10" }],
    });
  });

  it("serves /api/search, /api/navigation/badges, and /api/soc/handover", async () => {
    db.socCase.findMany.mockResolvedValue([{ id: "c-1", caseNumber: 7, title: "SSH Brute", severity: "HIGH", status: "OPEN" }]);
    db.assetProfile.findMany.mockResolvedValue([]);
    db.deviceInstance.findMany.mockResolvedValue([]);
    db.itTicket.findMany.mockResolvedValue([]);

    const shortSearch = await searchGet(new Request("http://localhost/api/search?q=a"));
    expect((await shortSearch.json()).data).toEqual({ cases: [], assets: [], devices: [], tickets: [] });

    const searchRes = await searchGet(new Request("http://localhost/api/search?q=%237"));
    expect((await searchRes.json()).data.cases).toHaveLength(1);

    db.socApprovalAction.count.mockResolvedValue(3);
    db.socCase.count.mockResolvedValue(5);
    db.itTicket.count.mockResolvedValue(2);
    const badgeRes = await badgesGet(new Request("http://localhost/api/navigation/badges"));
    expect((await badgeRes.json()).data).toEqual({ pendingApprovals: 3, openCases: 5, openTickets: 2 });

    db.socApprovalAction.findMany.mockResolvedValue([
      { actionType: "BLOCK_IP", targetLabel: "203.0.113.9", riskLevel: "HIGH", case: { caseNumber: 7, title: "SSH Brute" } },
    ]);
    db.socCase.count.mockResolvedValueOnce(1).mockResolvedValueOnce(4);
    db.socAlertEvent.count.mockResolvedValue(25);
    const handoverRes = await handoverGet(new Request("http://localhost/api/soc/handover?hours=12"));
    const handoverJson = await handoverRes.json();
    expect(handoverJson.data.summary).toMatchObject({
      alertCount: 25,
      pendingApprovalCount: 1,
      openUrgentCount: 1,
    });
    expect(handoverJson.data.markdown).toContain("# PACE SOC Shift Handover Brief (12h)");
    expect(handoverJson.data.markdown).toContain("203.0.113.9");
  });
});
