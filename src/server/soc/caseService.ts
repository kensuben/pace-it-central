import { z } from "zod";

import type { Prisma, SocCaseStatus } from "../../generated/prisma/client";
import { getPrismaClient } from "../db/client";
import { AppError } from "../errors";

import { executeApprovedAction } from "./activeResponseService";
import { computeReviewDueAt } from "./riskPolicyEngine";
import { createCaseTicket } from "./vigilEngine";

type Db = Prisma.TransactionClient;

export interface Actor {
  id: string;
  username: string;
}

const CASE_STATUSES = ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL", "CONTAINED", "RESOLVED", "CLOSED"] as const;
const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const STATUS_RANK: Record<SocCaseStatus, number> = {
  OPEN: 0,
  INVESTIGATING: 1,
  NEEDS_APPROVAL: 1,
  CONTAINED: 2,
  RESOLVED: 3,
  CLOSED: 4,
};
const userSummary = { select: { id: true, username: true, name: true, role: true } } as const;
const id = z.string().min(1).max(64);

export const listCasesSchema = z.object({
  status: z.enum(CASE_STATUSES).optional(),
  severity: z.enum(SEVERITIES).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const createCaseSchema = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().max(4000).optional(),
  severity: z.enum(SEVERITIES),
  deviceInstanceId: id.optional(),
  assetProfileId: id.optional(),
  alertIds: z.array(id).max(100).default([]),
});

export const updateCaseSchema = z
  .object({
    // NEEDS_APPROVAL is owned by the approval workflow.
    status: z.enum(["OPEN", "INVESTIGATING", "CONTAINED", "RESOLVED", "CLOSED"]).optional(),
    assignedToId: id.nullable().optional(),
    note: z.string().trim().min(1).max(4000).optional(),
    /** Human decision on priority, e.g. confirming a P1 the AI only suggested. */
    priority: z.enum(["P1", "P2", "P3", "P4"]).optional(),
  })
  .refine((value) => value.priority === undefined || value.note !== undefined, {
    message: "Changing the priority requires a note with the reason.",
    path: ["note"],
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), "Nothing to update.");

export const decisionSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().max(2000).optional(),
});

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join(".");
    throw new AppError("INVALID_REQUEST", `${path ? `${path}: ` : ""}${issue?.message ?? "Invalid input."}`, 400);
  }
  return result.data;
}

function audit(db: Db, actor: Actor, action: string, entityType: string, entityId: string, after: object) {
  return db.auditLog.create({
    data: {
      actorId: actor.username.slice(0, 128),
      actorUserId: actor.id,
      action,
      entityType,
      entityId,
      afterJson: after as Prisma.InputJsonValue,
    },
  });
}

export async function listCases(query: unknown) {
  const { status, severity, search, page, limit } = parseInput(listCasesSchema, query);
  const caseNumber = /^#?(\d{1,9})$/.exec(search ?? "")?.[1];
  const where: Prisma.SocCaseWhereInput = {
    status,
    severity,
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: "insensitive" } },
            { summary: { contains: search, mode: "insensitive" } },
            ...(caseNumber ? [{ caseNumber: Number(caseNumber) }] : []),
          ],
        }
      : {}),
  };
  const prisma = getPrismaClient();
  const [items, total, pendingApprovals] = await Promise.all([
    prisma.socCase.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        assignedTo: userSummary,
        _count: { select: { alerts: true, approvals: { where: { status: "PENDING" } } } },
      },
    }),
    prisma.socCase.count({ where }),
    prisma.socApprovalAction.count({ where: { status: "PENDING" } }),
  ]);
  return { items, total, page, limit, pendingApprovals };
}

export async function getCase(caseId: string) {
  const prisma = getPrismaClient();
  const socCase = await prisma.socCase.findUnique({
    where: { id: caseId },
    include: {
      assignedTo: userSummary,
      alerts: { orderBy: { occurredAt: "desc" }, take: 200 },
      runs: { orderBy: { startedAt: "desc" }, take: 50 },
      approvals: { orderBy: { createdAt: "desc" }, include: { decidedBy: userSummary } },
    },
  });
  if (!socCase) throw new AppError("NOT_FOUND", "Case not found.", 404);

  const [device, asset, ticket, notes] = await Promise.all([
    socCase.deviceInstanceId
      ? prisma.deviceInstance.findUnique({
          where: { id: socCase.deviceInstanceId },
          include: { building: true, floor: true, zone: true, rack: true, model: true },
        })
      : null,
    socCase.assetProfileId
      ? prisma.assetProfile.findUnique({
          where: { id: socCase.assetProfileId },
          include: { owner: true, orgUnit: true, location: true },
        })
      : null,
    socCase.ticketId ? prisma.itTicket.findUnique({ where: { id: socCase.ticketId } }) : null,
    prisma.auditLog.findMany({
      where: { entityType: "SocCase", entityId: caseId, action: "SOC_CASE_NOTE" },
      orderBy: { timestamp: "desc" },
      take: 100,
    }),
  ]);

  let blastRadius: {
    linkedNeighbors: Array<{ id: string; displayName: string; hostname: string; managementIp: string | null }>;
    sameRackDevices: Array<{ id: string; displayName: string; hostname: string; managementIp: string | null }>;
  } | null = null;
  if (device && typeof prisma.physicalLink?.findMany === "function") {
    try {
      const [links, rackDevices] = await Promise.all([
        prisma.physicalLink.findMany({
          where: {
            OR: [
              { sourcePort: { deviceInstanceId: device.id } },
              { targetPort: { deviceInstanceId: device.id } },
            ],
          },
          include: {
            sourcePort: { select: { device: { select: { id: true, displayName: true, hostname: true, managementIp: true } } } },
            targetPort: { select: { device: { select: { id: true, displayName: true, hostname: true, managementIp: true } } } },
          },
          take: 25,
        }),
        device.rackId && typeof prisma.deviceInstance?.findMany === "function"
          ? prisma.deviceInstance.findMany({
              where: { rackId: device.rackId, id: { not: device.id } },
              select: { id: true, displayName: true, hostname: true, managementIp: true },
              take: 25,
            })
          : Promise.resolve([]),
      ]);
      const neighborMap = new Map<string, { id: string; displayName: string; hostname: string; managementIp: string | null }>();
      for (const link of links ?? []) {
        const src = link.sourcePort?.device;
        const dst = link.targetPort?.device;
        if (src && src.id !== device.id) neighborMap.set(src.id, src);
        if (dst && dst.id !== device.id) neighborMap.set(dst.id, dst);
      }
      blastRadius = {
        linkedNeighbors: [...neighborMap.values()],
        sameRackDevices: rackDevices ?? [],
      };
    } catch {
      blastRadius = null;
    }
  }

  return {
    ...socCase,
    device,
    asset,
    ticket,
    blastRadius,
    notes: notes.map((entry) => ({
      id: entry.id,
      author: entry.actorId,
      note: (entry.afterJson as { note?: string } | null)?.note ?? "",
      createdAt: entry.timestamp,
    })),
  };
}

export const bulkUpdateCasesSchema = z
  .object({
    caseIds: z.array(id).min(1).max(50),
    status: z.enum(["OPEN", "INVESTIGATING", "CONTAINED", "RESOLVED", "CLOSED"]).optional(),
    assignedToId: id.nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.assignedToId !== undefined, "Nothing to update.");

export async function listPendingApprovals() {
  return getPrismaClient().socApprovalAction.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 100,
    include: {
      case: {
        select: { id: true, caseNumber: true, title: true, severity: true, priority: true, status: true },
      },
    },
  });
}

export async function bulkUpdateCases(body: unknown, actor: Actor) {
  const { caseIds, status, assignedToId } = parseInput(bulkUpdateCasesSchema, body);
  const uniqueIds = [...new Set(caseIds)];

  return getPrismaClient().$transaction(async (db) => {
    if (assignedToId !== undefined && assignedToId !== null) {
      const user = await db.user.findUnique({ where: { id: assignedToId } });
      if (!user?.isActive || (user.role !== "ADMIN" && user.role !== "SOC_ANALYST")) {
        throw new AppError("INVALID_ASSIGNEE", "The assignee must be an active analyst or admin.", 400);
      }
    }

    const cases = await db.socCase.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, status: true },
    });

    let updated = 0;
    const skipped: string[] = [];
    for (const item of cases) {
      try {
        if (assignedToId !== undefined) {
          await db.socCase.update({ where: { id: item.id }, data: { assignedToId } });
        }
        if (status) {
          await applyStatus(db, item.id, item.status, status);
        }
        updated += 1;
      } catch {
        skipped.push(item.id);
      }
    }

    await audit(db, actor, "SOC_CASES_BULK_UPDATED", "SocCase", uniqueIds[0]!, {
      caseIds: uniqueIds,
      status,
      assignedToId,
      updated,
      skipped,
    });

    return { requested: uniqueIds.length, updated, skipped };
  });
}

export interface SocOperationalKpis {
  mttaMinutes: number | null;
  mttrMinutes: number | null;
  slaBreachedCount: number;
  slaDueSoonCount: number;
  autoTriageRatePct: number;
  noiseReductionPct: number;
}

export async function computeSocOperationalKpis(now = new Date()): Promise<SocOperationalKpis> {
  const prisma = getPrismaClient();
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const dueSoonCutoff = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  const [slaBreachedCount, slaDueSoonCount, resolvedCases, recentAlerts] = await Promise.all([
    prisma.socCase.count({
      where: {
        status: { notIn: ["RESOLVED", "CLOSED"] },
        reviewDueAt: { lt: now },
      },
    }),
    prisma.socCase.count({
      where: {
        status: { notIn: ["RESOLVED", "CLOSED"] },
        reviewDueAt: { gte: now, lte: dueSoonCutoff },
      },
    }),
    prisma.socCase.findMany({
      where: { resolvedAt: { gte: since30d } },
      select: { createdAt: true, resolvedAt: true },
      take: 200,
    }),
    prisma.socAlertEvent.groupBy({
      by: ["outcome"],
      where: { occurredAt: { gte: since30d } },
      _count: { _all: true },
    }),
  ]);

  let mttrMinutes: number | null = null;
  if (resolvedCases.length > 0) {
    const totalMs = resolvedCases.reduce((sum, c) => {
      if (!c.resolvedAt) return sum;
      return sum + Math.max(0, c.resolvedAt.getTime() - c.createdAt.getTime());
    }, 0);
    mttrMinutes = Math.round(totalMs / resolvedCases.length / 60_000);
  }

  let totalAlerts = 0;
  let autoHandled = 0;
  let noiseSuppressed = 0;
  for (const row of recentAlerts) {
    const count = row._count._all;
    totalAlerts += count;
    if (row.outcome !== "WAITING_TRIAGE" && row.outcome !== "STILL_WORKING") {
      autoHandled += count;
    }
    if (row.outcome === "DISMISSED_NOISE" || row.outcome === "EXCLUDED" || row.outcome === "RESOLVED_AUTO") {
      noiseSuppressed += count;
    }
  }

  const triagedSamples = await prisma.socAlertEvent.findMany({
    where: { triagedAt: { gte: since30d } },
    select: { createdAt: true, triagedAt: true },
    orderBy: { triagedAt: "desc" },
    take: 200,
  });
  let mttaMinutes: number | null = null;
  if (triagedSamples.length > 0) {
    const totalMs = triagedSamples.reduce((sum, a) => {
      if (!a.triagedAt) return sum;
      return sum + Math.max(0, a.triagedAt.getTime() - a.createdAt.getTime());
    }, 0);
    mttaMinutes = Math.round((totalMs / triagedSamples.length / 60_000) * 10) / 10;
  }

  return {
    mttaMinutes,
    mttrMinutes,
    slaBreachedCount,
    slaDueSoonCount,
    autoTriageRatePct: totalAlerts > 0 ? Math.round((autoHandled / totalAlerts) * 100) : 0,
    noiseReductionPct: totalAlerts > 0 ? Math.round((noiseSuppressed / totalAlerts) * 100) : 0,
  };
}

export async function createCase(body: unknown, actor: Actor) {
  const { alertIds, ...data } = parseInput(createCaseSchema, body);
  return getPrismaClient().$transaction(async (db) => {
    if (data.deviceInstanceId && !(await db.deviceInstance.findUnique({ where: { id: data.deviceInstanceId } }))) {
      throw new AppError("INVALID_REQUEST", "Unknown deviceInstanceId.", 400);
    }
    if (data.assetProfileId && !(await db.assetProfile.findUnique({ where: { id: data.assetProfileId } }))) {
      throw new AppError("INVALID_REQUEST", "Unknown assetProfileId.", 400);
    }
    const socCase = await db.socCase.create({ data });
    if (alertIds.length) {
      const uniqueIds = [...new Set(alertIds)];
      const { count } = await db.socAlertEvent.updateMany({
        where: { id: { in: uniqueIds }, caseId: null, outcome: { not: "STILL_WORKING" } },
        data: { caseId: socCase.id, outcome: "ON_CASE" },
      });
      if (count !== uniqueIds.length) {
        throw new AppError("ALERT_UNAVAILABLE", "Some alerts are missing, already on a case or in triage.", 409);
      }
    }
    await audit(db, actor, "SOC_CASE_CREATED", "SocCase", socCase.id, { ...data, alertIds });
    return socCase;
  });
}

/** Moves a case to a new status and keeps its alerts and approvals consistent. */
async function applyStatus(db: Db, caseId: string, from: SocCaseStatus, to: SocCaseStatus) {
  if (from === to) return;
  const finished = STATUS_RANK[to] >= STATUS_RANK.RESOLVED;
  const reopening = STATUS_RANK[to] < STATUS_RANK[from];
  if (reopening && to !== "OPEN" && to !== "INVESTIGATING") {
    throw new AppError("INVALID_TRANSITION", `A case cannot move from ${from} to ${to}.`, 409);
  }
  const now = new Date();
  await db.socCase.update({
    where: { id: caseId },
    data: {
      status: to,
      ...(reopening ? { resolvedAt: null, closedAt: null } : {}),
      ...(to === "RESOLVED" ? { resolvedAt: now } : {}),
      ...(to === "CLOSED" ? { closedAt: now } : {}),
      ...(to === "CLOSED" && STATUS_RANK[from] < STATUS_RANK.RESOLVED ? { resolvedAt: now } : {}),
    },
  });
  if (finished) {
    await db.socAlertEvent.updateMany({
      where: { caseId, outcome: { notIn: ["EXCLUDED", "DISMISSED_NOISE", "RESOLVED_AUTO"] } },
      data: { outcome: "CLOSED_HUMAN" },
    });
    await db.socApprovalAction.updateMany({ where: { caseId, status: "PENDING" }, data: { status: "EXPIRED" } });
  } else if (reopening) {
    await db.socAlertEvent.updateMany({ where: { caseId, outcome: "CLOSED_HUMAN" }, data: { outcome: "ON_CASE" } });
  }
}

export async function updateCase(caseId: string, body: unknown, actor: Actor) {
  const { status, assignedToId, note, priority } = parseInput(updateCaseSchema, body);
  await getPrismaClient().$transaction(async (db) => {
    const current = await db.socCase.findUnique({ where: { id: caseId } });
    if (!current) throw new AppError("NOT_FOUND", "Case not found.", 404);

    if (assignedToId !== undefined) {
      if (assignedToId) {
        const user = await db.user.findUnique({ where: { id: assignedToId } });
        if (!user?.isActive || (user.role !== "ADMIN" && user.role !== "SOC_ANALYST")) {
          throw new AppError("INVALID_ASSIGNEE", "The assignee must be an active analyst or admin.", 400);
        }
      }
      await db.socCase.update({ where: { id: caseId }, data: { assignedToId } });
    }
    if (status) await applyStatus(db, caseId, current.status, status);
    if (status || assignedToId !== undefined) {
      await audit(db, actor, "SOC_CASE_UPDATED", "SocCase", caseId, { from: current.status, status, assignedToId });
    }
    if (priority) {
      const now = new Date();
      const assessment = (current.assessmentJson ?? {}) as Record<string, unknown>;
      await db.socCase.update({
        where: { id: caseId },
        data: {
          priority,
          reviewDueAt: computeReviewDueAt(priority, now),
          assessmentJson: {
            ...assessment,
            priorityOverride: { from: current.priority, to: priority, by: actor.username, at: now.toISOString() },
          } as Prisma.InputJsonValue,
        },
      });
      await audit(db, actor, "SOC_CASE_PRIORITY_CHANGED", "SocCase", caseId, { from: current.priority, to: priority, note });
    }
    if (note) await audit(db, actor, "SOC_CASE_NOTE", "SocCase", caseId, { note });
  });
  return getCase(caseId);
}

const isExternalAction = (actionType: string) => actionType === "RESTART_AGENT" || actionType === "BLOCK_IP";

interface ApprovalResult {
  status: string;
  executed: boolean;
  message: string;
  ticketId?: string;
}

/**
 * Three steps, so that no network call runs inside a database transaction. If the process dies
 * after dispatch, the action stays APPROVED/DISPATCHING for a person to check; it never returns
 * to PENDING, so it cannot run twice.
 */
export async function decideApproval(approvalId: string, body: unknown, actor: Actor) {
  const { decision, note } = parseInput(decisionSchema, body);
  const prisma = getPrismaClient();
  const status = decision === "APPROVE" ? ("APPROVED" as const) : ("REJECTED" as const);

  const { approval, internal } = await prisma.$transaction(async (db) => {
    const approval = await db.socApprovalAction.findUnique({ where: { id: approvalId }, include: { case: true } });
    if (!approval) throw new AppError("NOT_FOUND", "Approval not found.", 404);
    const dispatching = status === "APPROVED" && isExternalAction(approval.actionType);

    // Conditional update so two analysts cannot both decide (and execute) it.
    const claimed = await db.socApprovalAction.updateMany({
      where: { id: approvalId, status: "PENDING" },
      data: {
        status,
        decidedById: actor.id,
        decisionNote: note ?? null,
        decidedAt: new Date(),
        ...(dispatching
          ? { executionResult: { status: "DISPATCHING", executed: false, message: "Sent; result not recorded yet." } }
          : {}),
      },
    });
    if (claimed.count === 0) {
      throw new AppError("ALREADY_DECIDED", "This action has already been decided or has expired.", 409);
    }

    let internal: ApprovalResult | null = null;
    if (status === "REJECTED") {
      internal = { status: "REJECTED", executed: false, message: "Rejected; no action was taken." };
    } else if (approval.actionType === "CLOSE_CASE") {
      await applyStatus(db, approval.caseId, approval.case.status, "CLOSED");
      internal = { status: "EXECUTED", executed: true, message: "The case was closed." };
    } else if (approval.actionType === "CREATE_TICKET") {
      const ticketId = await createCaseTicket(db, approval.case, actor.id);
      internal = { status: "EXECUTED", executed: true, message: "A ticket is linked to the case.", ticketId };
    } else if (!dispatching) {
      internal = {
        status: "QUEUED_MANUAL",
        executed: false,
        message:
          "Approved and recorded. No automated executor is connected, so nothing was sent to Wazuh or any device; perform this action manually.",
      };
    }
    return { approval, internal };
  });

  const result: ApprovalResult = internal ?? (await executeApprovedAction(approval));

  await prisma.$transaction(async (db) => {
    await db.socApprovalAction.update({
      where: { id: approvalId },
      data: { executionResult: { ...result }, executedAt: result.executed ? new Date() : null },
    });

    // Once nothing is waiting on a human, the case and its alerts go back to normal work.
    const pending = await db.socApprovalAction.count({ where: { caseId: approval.caseId, status: "PENDING" } });
    if (pending === 0) {
      await db.socCase.updateMany({
        where: { id: approval.caseId, status: "NEEDS_APPROVAL" },
        data: { status: "INVESTIGATING" },
      });
      await db.socAlertEvent.updateMany({
        where: { caseId: approval.caseId, outcome: "NEEDS_YOU" },
        data: { outcome: "ON_CASE" },
      });
    }
    await audit(db, actor, `SOC_APPROVAL_${status}`, "SocApprovalAction", approvalId, {
      caseId: approval.caseId,
      actionType: approval.actionType,
      note,
      result,
    });
  });
  return { id: approvalId, caseId: approval.caseId, status, executionResult: result };
}
