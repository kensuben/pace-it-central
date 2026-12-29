import { sanitizeCsvCell } from "@/lib/security";
import { getPrismaClient } from "@/server/db/client";
import { getLatestStoredMetrics } from "@/server/soc/metricsIngestService";
import { getVulnerabilities, type Vulnerability } from "@/server/soc/vulnerabilityService";
import { listAgents, type WazuhAgent } from "@/server/soc/wazuhClient";

export type ExecutivePeriod = "7d" | "30d" | "90d";

const PERIOD_DAYS: Record<ExecutivePeriod, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

const DAY_MS = 86_400_000;
const EXPIRY_WINDOW_DAYS = 60;

export interface ExecutiveReport {
  period: ExecutivePeriod;
  periodDays: number;
  windowStart: string;
  generatedAt: string;
  soc: {
    alerts: {
      total: number;
      bySeverity: { critical: number; high: number; medium: number; low: number };
      byOutcome: { outcome: string; count: number }[];
      daily: { date: string; count: number }[];
    };
    cases: {
      createdInWindow: number;
      openNow: number;
      resolvedInWindow: number;
      pendingApprovals: number;
    };
    agents: {
      available: boolean;
      error?: string;
      total: number;
      active: number;
      disconnected: number;
      neverConnected: number;
      hostTelemetry: {
        agentId: string;
        agentName: string;
        status: string;
        cpu: number | null;
        memory: number | null;
        storage: number | null;
        sampledAt: string | null;
      }[];
    };
    vulnerabilities: {
      available: boolean;
      error?: string;
      total: number;
      stats: { Critical: number; High: number; Medium: number; Low: number };
      topCves: {
        cve: string;
        severity: string;
        score: number | null;
        packageName: string | null;
        agentName: string | null;
      }[];
    };
  };
  itam: {
    assets: {
      total: number;
      inUse: number;
      unassigned: number;
      linkedToDigitalTwin: number;
      totalValueVnd: number;
      warrantyExpiring60d: number;
      warrantyExpired: number;
      byStatus: { status: string; count: number }[];
      byCategory: { category: string; count: number }[];
      byOrgUnit: { name: string; count: number }[];
    };
    contracts: {
      total: number;
      active: number;
      expiring60d: number;
      expired: number;
      totalCostVnd: number;
      attentionItems: {
        contractNumber: string;
        title: string;
        vendorName: string;
        endDate: string;
        costVnd: number | null;
        state: "expired" | "expiring";
      }[];
    };
    licenses: {
      total: number;
      seatsTotal: number;
      seatsUsed: number;
      utilizationPct: number;
      overAllocated: number;
      expiring60d: number;
      totalCostVnd: number;
    };
    tickets: {
      createdInWindow: number;
      openNow: number;
      resolvedInWindow: number;
      socAiCreatedInWindow: number;
      byPriority: { CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number };
    };
  };
}

function normalizeSeverity(raw: string | null | undefined): "critical" | "high" | "medium" | "low" {
  const value = (raw ?? "").toLowerCase();
  if (value === "critical") return "critical";
  if (value === "high") return "high";
  if (value === "medium" || value === "warning") return "medium";
  return "low";
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function buildEmptyDailySeries(windowStart: Date, days: number): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i <= days; i += 1) {
    const d = new Date(windowStart.getTime() + i * DAY_MS);
    map.set(dateKey(d), 0);
  }
  return map;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Data source unavailable";
}

export async function buildExecutiveReport(
  period: ExecutivePeriod = "30d",
  now = new Date(),
): Promise<ExecutiveReport> {
  const prisma = getPrismaClient();
  const periodDays = PERIOD_DAYS[period];
  const windowStart = new Date(now.getTime() - periodDays * DAY_MS);
  const expiryHorizon = new Date(now.getTime() + EXPIRY_WINDOW_DAYS * DAY_MS);

  const [
    alertEvents,
    casesCreated,
    casesOpen,
    casesResolved,
    pendingApprovals,
    agentsResult,
    latestMetrics,
    vulnsResult,
    assets,
    orgUnits,
    contracts,
    licenses,
    ticketsCreated,
    ticketsOpenRows,
    ticketsResolved,
    ticketsSocAi,
  ] = await Promise.all([
    prisma.socAlertEvent.findMany({
      where: { occurredAt: { gte: windowStart } },
      select: { severity: true, outcome: true, occurredAt: true },
    }),
    prisma.socCase.count({ where: { createdAt: { gte: windowStart } } }),
    prisma.socCase.count({
      where: { status: { in: ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL", "CONTAINED"] } },
    }),
    prisma.socCase.count({
      where: {
        OR: [
          { resolvedAt: { gte: windowStart } },
          { closedAt: { gte: windowStart } },
        ],
      },
    }),
    prisma.socApprovalAction.count({ where: { status: "PENDING" } }),
    listAgents("limit=500")
      .then((agents): { ok: true; agents: WazuhAgent[] } => ({ ok: true, agents }))
      .catch((error): { ok: false; error: string } => ({ ok: false, error: errorText(error) })),
    getLatestStoredMetrics(),
    getVulnerabilities({ page: 1, limit: 10 })
      .then((result) => ({ ok: true as const, result }))
      .catch((error) => ({ ok: false as const, error: errorText(error) })),
    prisma.assetProfile.findMany({
      select: {
        status: true,
        category: true,
        ownerId: true,
        orgUnitId: true,
        deviceInstanceId: true,
        purchaseCostVnd: true,
        warrantyExpiry: true,
      },
    }),
    prisma.organizationUnit.findMany({ select: { id: true, name: true } }),
    prisma.contract.findMany({
      select: {
        contractNumber: true,
        title: true,
        vendorName: true,
        endDate: true,
        costVnd: true,
      },
      orderBy: { endDate: "asc" },
    }),
    prisma.softwareLicense.findMany({
      select: {
        seatsTotal: true,
        seatsUsed: true,
        expiryDate: true,
        costVnd: true,
      },
    }),
    prisma.itTicket.count({ where: { createdAt: { gte: windowStart } } }),
    prisma.itTicket.findMany({
      where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } },
      select: { priority: true },
    }),
    prisma.itTicket.count({
      where: {
        OR: [
          { resolvedAt: { gte: windowStart } },
          { closedAt: { gte: windowStart } },
        ],
      },
    }),
    prisma.itTicket.count({
      where: { createdAt: { gte: windowStart }, source: "SOC_AI" },
    }),
  ]);

  // --- SOC Alerts ---
  const alertBySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
  const alertOutcomeMap = new Map<string, number>();
  const dailyMap = buildEmptyDailySeries(windowStart, periodDays);

  for (const event of alertEvents) {
    alertBySeverity[normalizeSeverity(event.severity)] += 1;
    alertOutcomeMap.set(event.outcome, (alertOutcomeMap.get(event.outcome) ?? 0) + 1);
    const key = dateKey(event.occurredAt);
    if (dailyMap.has(key)) dailyMap.set(key, (dailyMap.get(key) ?? 0) + 1);
  }

  const byOutcome = [...alertOutcomeMap.entries()]
    .map(([outcome, count]) => ({ outcome, count }))
    .sort((a, b) => b.count - a.count);

  // --- Wazuh Agents + Host Telemetry ---
  let agentsSection: ExecutiveReport["soc"]["agents"];
  if (agentsResult.ok) {
    const list = agentsResult.agents;
    const active = list.filter((a) => a.status === "active").length;
    const disconnected = list.filter((a) => a.status === "disconnected").length;
    const neverConnected = list.filter((a) => a.status === "never_connected").length;
    const hostTelemetry = list.slice(0, 15).map((agent) => {
      const m = latestMetrics.get(agent.id);
      return {
        agentId: agent.id,
        agentName: agent.name,
        status: agent.status ?? "unknown",
        cpu: m?.cpu ?? null,
        memory: m?.memory ?? null,
        storage: m?.storage ?? null,
        sampledAt: m?.timestamp ?? null,
      };
    });
    agentsSection = {
      available: true,
      total: list.length,
      active,
      disconnected,
      neverConnected,
      hostTelemetry,
    };
  } else {
    agentsSection = {
      available: false,
      error: agentsResult.error,
      total: 0,
      active: 0,
      disconnected: 0,
      neverConnected: 0,
      hostTelemetry: [],
    };
  }

  // --- Vulnerabilities ---
  let vulnsSection: ExecutiveReport["soc"]["vulnerabilities"];
  if (vulnsResult.ok) {
    const { total, stats, items } = vulnsResult.result;
    vulnsSection = {
      available: true,
      total,
      stats: {
        Critical: stats.Critical ?? 0,
        High: stats.High ?? 0,
        Medium: stats.Medium ?? 0,
        Low: stats.Low ?? 0,
      },
      topCves: items.slice(0, 10).map((item: Vulnerability) => ({
        cve: item.cve,
        severity: item.severity,
        score: item.score,
        packageName: item.packageName,
        agentName: item.agentName,
      })),
    };
  } else {
    vulnsSection = {
      available: false,
      error: vulnsResult.error,
      total: 0,
      stats: { Critical: 0, High: 0, Medium: 0, Low: 0 },
      topCves: [],
    };
  }

  // --- IT Assets ---
  const orgNameById = new Map(orgUnits.map((unit) => [unit.id, unit.name]));
  const statusMap = new Map<string, number>();
  const categoryMap = new Map<string, number>();
  const orgMap = new Map<string, number>();
  let inUse = 0;
  let unassigned = 0;
  let linkedToDigitalTwin = 0;
  let totalValueVnd = 0;
  let warrantyExpiring60d = 0;
  let warrantyExpired = 0;

  for (const asset of assets) {
    if (asset.status === "IN_USE") inUse += 1;
    if (!asset.ownerId) unassigned += 1;
    if (asset.deviceInstanceId) linkedToDigitalTwin += 1;
    totalValueVnd += asset.purchaseCostVnd ?? 0;
    if (asset.warrantyExpiry) {
      if (asset.warrantyExpiry < now) warrantyExpired += 1;
      else if (asset.warrantyExpiry <= expiryHorizon) warrantyExpiring60d += 1;
    }
    statusMap.set(asset.status, (statusMap.get(asset.status) ?? 0) + 1);
    const cat = asset.category || "Uncategorized";
    categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + 1);
    const orgLabel = asset.orgUnitId ? (orgNameById.get(asset.orgUnitId) ?? "Unknown") : "Unassigned";
    orgMap.set(orgLabel, (orgMap.get(orgLabel) ?? 0) + 1);
  }

  // --- Contracts ---
  let contractActive = 0;
  let contractExpiring = 0;
  let contractExpired = 0;
  let contractTotalCostVnd = 0;
  const attentionItems: ExecutiveReport["itam"]["contracts"]["attentionItems"] = [];

  for (const contract of contracts) {
    contractTotalCostVnd += contract.costVnd ?? 0;
    if (contract.endDate < now) {
      contractExpired += 1;
      if (attentionItems.length < 10) {
        attentionItems.push({
          contractNumber: contract.contractNumber,
          title: contract.title,
          vendorName: contract.vendorName,
          endDate: contract.endDate.toISOString(),
          costVnd: contract.costVnd,
          state: "expired",
        });
      }
    } else if (contract.endDate <= expiryHorizon) {
      contractActive += 1;
      contractExpiring += 1;
      if (attentionItems.length < 10) {
        attentionItems.push({
          contractNumber: contract.contractNumber,
          title: contract.title,
          vendorName: contract.vendorName,
          endDate: contract.endDate.toISOString(),
          costVnd: contract.costVnd,
          state: "expiring",
        });
      }
    } else {
      contractActive += 1;
    }
  }

  // --- Licenses ---
  let seatsTotal = 0;
  let seatsUsed = 0;
  let overAllocated = 0;
  let licensesExpiring60d = 0;
  let licensesTotalCostVnd = 0;
  for (const license of licenses) {
    seatsTotal += license.seatsTotal;
    seatsUsed += license.seatsUsed;
    licensesTotalCostVnd += license.costVnd ?? 0;
    if (license.seatsUsed > license.seatsTotal) overAllocated += 1;
    if (license.expiryDate && license.expiryDate >= now && license.expiryDate <= expiryHorizon) {
      licensesExpiring60d += 1;
    }
  }
  const utilizationPct = seatsTotal > 0 ? Math.round((seatsUsed / seatsTotal) * 100) : 0;

  // --- IT Tickets ---
  const ticketPriority = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const ticket of ticketsOpenRows) {
    if (ticket.priority in ticketPriority) {
      ticketPriority[ticket.priority as keyof typeof ticketPriority] += 1;
    }
  }

  return {
    period,
    periodDays,
    windowStart: windowStart.toISOString(),
    generatedAt: now.toISOString(),
    soc: {
      alerts: {
        total: alertEvents.length,
        bySeverity: alertBySeverity,
        byOutcome,
        daily: [...dailyMap.entries()].map(([date, count]) => ({ date, count })),
      },
      cases: {
        createdInWindow: casesCreated,
        openNow: casesOpen,
        resolvedInWindow: casesResolved,
        pendingApprovals,
      },
      agents: agentsSection,
      vulnerabilities: vulnsSection,
    },
    itam: {
      assets: {
        total: assets.length,
        inUse,
        unassigned,
        linkedToDigitalTwin,
        totalValueVnd,
        warrantyExpiring60d,
        warrantyExpired,
        byStatus: [...statusMap.entries()]
          .map(([status, count]) => ({ status, count }))
          .sort((a, b) => b.count - a.count),
        byCategory: [...categoryMap.entries()]
          .map(([category, count]) => ({ category, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
        byOrgUnit: [...orgMap.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
      contracts: {
        total: contracts.length,
        active: contractActive,
        expiring60d: contractExpiring,
        expired: contractExpired,
        totalCostVnd: contractTotalCostVnd,
        attentionItems,
      },
      licenses: {
        total: licenses.length,
        seatsTotal,
        seatsUsed,
        utilizationPct,
        overAllocated,
        expiring60d: licensesExpiring60d,
        totalCostVnd: licensesTotalCostVnd,
      },
      tickets: {
        createdInWindow: ticketsCreated,
        openNow: ticketsOpenRows.length,
        resolvedInWindow: ticketsResolved,
        socAiCreatedInWindow: ticketsSocAi,
        byPriority: ticketPriority,
      },
    },
  };
}

export function executiveReportToCsv(report: ExecutiveReport): string {
  const rows: unknown[][] = [
    ["Section", "Metric", "Value", "Detail"],
    ["Overview", "Period", report.period, `Since ${report.windowStart}`],
    ["Overview", "Generated At", report.generatedAt, "PACE IT Central Executive Report"],
    ["SOC Alerts", "Total in window", report.soc.alerts.total, `${report.periodDays} days`],
    ["SOC Alerts", "Critical", report.soc.alerts.bySeverity.critical, ""],
    ["SOC Alerts", "High", report.soc.alerts.bySeverity.high, ""],
    ["SOC Alerts", "Medium", report.soc.alerts.bySeverity.medium, ""],
    ["SOC Alerts", "Low", report.soc.alerts.bySeverity.low, ""],
    ...report.soc.alerts.byOutcome.map((item) => ["SOC Alert Outcome", item.outcome, item.count, ""]),
    ["SOC Cases", "Created in window", report.soc.cases.createdInWindow, ""],
    ["SOC Cases", "Open now", report.soc.cases.openNow, ""],
    ["SOC Cases", "Resolved in window", report.soc.cases.resolvedInWindow, ""],
    ["SOC Cases", "Pending approvals", report.soc.cases.pendingApprovals, ""],
    ["Wazuh Agents", "Available", report.soc.agents.available ? "yes" : "no", report.soc.agents.error ?? ""],
    ["Wazuh Agents", "Total", report.soc.agents.total, ""],
    ["Wazuh Agents", "Active", report.soc.agents.active, ""],
    ["Wazuh Agents", "Disconnected", report.soc.agents.disconnected, ""],
    ["Wazuh Agents", "Never connected", report.soc.agents.neverConnected, ""],
    ...report.soc.agents.hostTelemetry.map((host) => [
      "Host Telemetry",
      `${host.agentName} (#${host.agentId})`,
      host.status,
      `CPU=${host.cpu ?? "N/A"}% RAM=${host.memory ?? "N/A"}% Disk=${host.storage ?? "N/A"}%`,
    ]),
    ["Vulnerabilities", "Available", report.soc.vulnerabilities.available ? "yes" : "no", report.soc.vulnerabilities.error ?? ""],
    ["Vulnerabilities", "Total", report.soc.vulnerabilities.total, ""],
    ["Vulnerabilities", "Critical", report.soc.vulnerabilities.stats.Critical, ""],
    ["Vulnerabilities", "High", report.soc.vulnerabilities.stats.High, ""],
    ["Vulnerabilities", "Medium", report.soc.vulnerabilities.stats.Medium, ""],
    ["Vulnerabilities", "Low", report.soc.vulnerabilities.stats.Low, ""],
    ...report.soc.vulnerabilities.topCves.map((cve) => [
      "Top CVE",
      cve.cve,
      cve.severity,
      `CVSS=${cve.score ?? "N/A"} pkg=${cve.packageName ?? ""} agent=${cve.agentName ?? ""}`,
    ]),
    ["IT Assets", "Total", report.itam.assets.total, ""],
    ["IT Assets", "In use", report.itam.assets.inUse, ""],
    ["IT Assets", "Unassigned", report.itam.assets.unassigned, ""],
    ["IT Assets", "Linked to Digital Twin", report.itam.assets.linkedToDigitalTwin, ""],
    ["IT Assets", "Total purchase value (VND)", report.itam.assets.totalValueVnd, ""],
    ["IT Assets", "Warranty expiring (60d)", report.itam.assets.warrantyExpiring60d, ""],
    ["IT Assets", "Warranty expired", report.itam.assets.warrantyExpired, ""],
    ...report.itam.assets.byStatus.map((item) => ["IT Assets Status", item.status, item.count, ""]),
    ...report.itam.assets.byCategory.map((item) => ["IT Assets Category", item.category, item.count, ""]),
    ...report.itam.assets.byOrgUnit.map((item) => ["IT Assets Org Unit", item.name, item.count, ""]),
    ["Contracts", "Total", report.itam.contracts.total, ""],
    ["Contracts", "Active", report.itam.contracts.active, ""],
    ["Contracts", "Expiring (60d)", report.itam.contracts.expiring60d, ""],
    ["Contracts", "Expired", report.itam.contracts.expired, ""],
    ["Contracts", "Total cost (VND)", report.itam.contracts.totalCostVnd, ""],
    ...report.itam.contracts.attentionItems.map((item) => [
      "Contract Attention",
      item.title,
      item.state,
      `${item.contractNumber} | ${item.vendorName} | end=${item.endDate.slice(0, 10)} | cost=${item.costVnd ?? 0}`,
    ]),
    ["Licenses", "Total", report.itam.licenses.total, ""],
    ["Licenses", "Seats used / total", `${report.itam.licenses.seatsUsed}/${report.itam.licenses.seatsTotal}`, `${report.itam.licenses.utilizationPct}%`],
    ["Licenses", "Over-allocated", report.itam.licenses.overAllocated, ""],
    ["Licenses", "Expiring (60d)", report.itam.licenses.expiring60d, ""],
    ["Licenses", "Total cost (VND)", report.itam.licenses.totalCostVnd, ""],
    ["IT Tickets", "Created in window", report.itam.tickets.createdInWindow, ""],
    ["IT Tickets", "Open now", report.itam.tickets.openNow, ""],
    ["IT Tickets", "Resolved in window", report.itam.tickets.resolvedInWindow, ""],
    ["IT Tickets", "Created from SOC AI", report.itam.tickets.socAiCreatedInWindow, ""],
    ["IT Tickets", "Open Critical", report.itam.tickets.byPriority.CRITICAL, ""],
    ["IT Tickets", "Open High", report.itam.tickets.byPriority.HIGH, ""],
    ["IT Tickets", "Open Medium", report.itam.tickets.byPriority.MEDIUM, ""],
    ["IT Tickets", "Open Low", report.itam.tickets.byPriority.LOW, ""],
  ];

  return rows.map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n");
}
