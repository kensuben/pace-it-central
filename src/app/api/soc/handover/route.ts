import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const rawHours = Number(new URL(request.url).searchParams.get("hours") ?? "24");
    const hours = Number.isFinite(rawHours) ? Math.max(1, Math.min(168, Math.trunc(rawHours))) : 24;
    const now = new Date();
    const since = new Date(now.getTime() - hours * 3_600_000);
    const prisma = getPrismaClient();

    const [openUrgentCases, pendingApprovals, slaBreachedCases, closedInWindow, alertCount] =
      await Promise.all([
        prisma.socCase.findMany({
          where: {
            status: { notIn: ["RESOLVED", "CLOSED"] },
            OR: [{ severity: { in: ["CRITICAL", "HIGH"] } }, { priority: { in: ["P1", "P2"] } }],
          },
          select: {
            caseNumber: true,
            title: true,
            severity: true,
            priority: true,
            status: true,
            reviewDueAt: true,
            assignedTo: { select: { name: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 15,
        }),
        prisma.socApprovalAction.findMany({
          where: { status: "PENDING" },
          select: {
            actionType: true,
            targetLabel: true,
            riskLevel: true,
            case: { select: { caseNumber: true, title: true } },
          },
          orderBy: { createdAt: "asc" },
          take: 15,
        }),
        prisma.socCase.count({
          where: {
            status: { notIn: ["RESOLVED", "CLOSED"] },
            reviewDueAt: { lt: now },
          },
        }),
        prisma.socCase.count({
          where: {
            OR: [{ resolvedAt: { gte: since } }, { closedAt: { gte: since } }],
          },
        }),
        prisma.socAlertEvent.count({ where: { occurredAt: { gte: since } } }),
      ]);

    const lines = [
      `# PACE SOC Shift Handover Brief (${hours}h)`,
      `Generated: ${now.toISOString()}`,
      "",
      "## Snapshot",
      `- Alerts ingested (${hours}h): **${alertCount}**`,
      `- Cases resolved/closed (${hours}h): **${closedInWindow}**`,
      `- Open P1/P2 / High+ cases: **${openUrgentCases.length}**`,
      `- Pending approvals: **${pendingApprovals.length}**`,
      `- SLA breached cases: **${slaBreachedCases}**`,
      "",
      "## Pending Approvals (Action Required)",
      ...(pendingApprovals.length === 0
        ? ["- None"]
        : pendingApprovals.map(
            (a) =>
              `- **[${a.riskLevel}] ${a.actionType}** on \`${a.targetLabel}\` (Case #${a.case.caseNumber})`,
          )),
      "",
      "## Open High / Critical Cases",
      ...(openUrgentCases.length === 0
        ? ["- None"]
        : openUrgentCases.map(
            (c) =>
              `- **#${c.caseNumber}** [${c.priority ?? c.severity}] ${c.title} — *${c.status}* (${c.assignedTo?.name ?? "Unassigned"})`,
          )),
    ];

    return apiSuccess({
      hours,
      generatedAt: now.toISOString(),
      summary: {
        alertCount,
        closedInWindow,
        openUrgentCount: openUrgentCases.length,
        pendingApprovalCount: pendingApprovals.length,
        slaBreachedCases,
      },
      markdown: lines.join("\n"),
    });
  } catch (error) {
    return apiError(error);
  }
}
