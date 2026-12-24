import { z } from "zod";

import type { Prisma, TicketStatus } from "@/generated/prisma/client";
import { isSafeAdminServiceUrl } from "@/lib/security";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import {
  idSchema,
  type ItamActor,
  optionalId,
  optionalText,
  paginationShape,
  parseInput,
  requiredText,
  runMutation,
  writeAudit,
} from "./organizationService";

const ticketStatus = z.enum(["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED", "CLOSED"]);
const ticketPriority = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const ticketSource = z.enum(["MANUAL", "SOC_AI", "GLPI", "JIRA"]);

const editableShape = {
  title: requiredText(300),
  description: requiredText(10_000),
  status: ticketStatus.optional(),
  priority: ticketPriority.optional(),
  socCaseId: optionalId,
  deviceInstanceId: optionalId,
  assetProfileId: optionalId,
  assigneeId: optionalId,
  resolutionNote: optionalText(10_000),
};
const createTicketSchema = z.strictObject({
  ...editableShape,
  source: ticketSource.optional(),
  externalSource: z.enum(["GLPI", "JIRA"]).nullable().optional(),
  externalId: optionalText(200),
  // Rendered as a link, so only plain http(s) URLs are accepted.
  externalUrl: z
    .string()
    .max(2000)
    .refine(isSafeAdminServiceUrl, "Must be an http(s) URL without credentials.")
    .nullable()
    .optional(),
});
// Origin fields are fixed once the ticket exists.
const updateTicketSchema = z.strictObject(editableShape).partial();

const listTicketsSchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: ticketStatus.optional(),
  priority: ticketPriority.optional(),
  source: ticketSource.optional(),
  assigneeId: idSchema.optional(),
  socCaseId: idSchema.optional(),
  deviceInstanceId: idSchema.optional(),
  assetProfileId: idSchema.optional(),
  ...paginationShape,
});

const ticketInclude = {
  assignee: { select: { id: true, name: true, username: true } },
  createdBy: { select: { id: true, name: true, username: true } },
} satisfies Prisma.ItTicketInclude;

/**
 * Timestamp changes for a status transition. Closing implies resolution;
 * reopening clears both; repeating a status keeps the original times.
 */
export function ticketTimestamps(
  next: TicketStatus,
  current: { resolvedAt: Date | null; closedAt: Date | null } = { resolvedAt: null, closedAt: null },
  now: Date = new Date(),
): { resolvedAt: Date | null; closedAt: Date | null } {
  if (next === "RESOLVED") return { resolvedAt: current.resolvedAt ?? now, closedAt: null };
  if (next === "CLOSED") return { resolvedAt: current.resolvedAt ?? now, closedAt: current.closedAt ?? now };
  return { resolvedAt: null, closedAt: null };
}

export async function listTickets(filters: unknown = {}) {
  const { search, page, pageSize, ...exact } = parseInput(listTicketsSchema, filters);
  const contains = { contains: search ?? "", mode: "insensitive" as const };
  const number = /^#?(\d{1,9})$/.exec(search ?? "")?.[1];
  const where: Prisma.ItTicketWhereInput = {
    ...exact,
    ...(search
      ? {
          OR: [
            { title: contains },
            { description: contains },
            ...(number ? [{ ticketNumber: Number(number) }] : []),
          ],
        }
      : {}),
  };
  const prisma = getPrismaClient();
  const [items, total] = await Promise.all([
    prisma.itTicket.findMany({
      where,
      include: ticketInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.itTicket.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function getTicket(id: string) {
  const ticket = await getPrismaClient().itTicket.findUnique({ where: { id }, include: ticketInclude });
  if (!ticket) throw new AppError("TICKET_NOT_FOUND", "Ticket was not found.", 404);
  return ticket;
}

async function assertTicketRefs(tx: Prisma.TransactionClient, data: z.infer<typeof updateTicketSchema>) {
  const select = { id: true } as const;
  const missing = (field: string) =>
    new AppError("REFERENCE_NOT_FOUND", `${field}: referenced record was not found.`, 404);
  if (data.socCaseId && !(await tx.socCase.findUnique({ where: { id: data.socCaseId }, select }))) {
    throw missing("socCaseId");
  }
  if (
    data.deviceInstanceId &&
    !(await tx.deviceInstance.findUnique({ where: { id: data.deviceInstanceId }, select }))
  ) {
    throw missing("deviceInstanceId");
  }
  if (data.assetProfileId && !(await tx.assetProfile.findUnique({ where: { id: data.assetProfileId }, select }))) {
    throw missing("assetProfileId");
  }
  if (data.assigneeId) {
    const user = await tx.user.findUnique({ where: { id: data.assigneeId }, select: { isActive: true } });
    if (!user?.isActive) throw missing("assigneeId");
  }
}

export async function createTicket(input: unknown, actor: ItamActor) {
  const data = parseInput(createTicketSchema, input);
  return runMutation(async (tx) => {
    await assertTicketRefs(tx, data);
    const created = await tx.itTicket.create({
      data: { ...data, ...ticketTimestamps(data.status ?? "OPEN"), createdById: actor.id },
    });
    await writeAudit(tx, actor, "TICKET_CREATE", "ItTicket", created.id, undefined, created);
    return created;
  });
}

export async function updateTicket(id: string, input: unknown, actor: ItamActor) {
  const data = parseInput(updateTicketSchema, input);
  return runMutation(async (tx) => {
    const before = await tx.itTicket.findUnique({ where: { id } });
    if (!before) throw new AppError("TICKET_NOT_FOUND", "Ticket was not found.", 404);
    await assertTicketRefs(tx, data);
    const timestamps =
      data.status && data.status !== before.status ? ticketTimestamps(data.status, before) : {};
    const updated = await tx.itTicket.update({ where: { id }, data: { ...data, ...timestamps } });
    await writeAudit(tx, actor, "TICKET_UPDATE", "ItTicket", id, before, updated);
    return updated;
  });
}

export async function deleteTicket(id: string, actor: ItamActor) {
  return runMutation(async (tx) => {
    const before = await tx.itTicket.findUnique({ where: { id } });
    if (!before) throw new AppError("TICKET_NOT_FOUND", "Ticket was not found.", 404);
    await tx.itTicket.delete({ where: { id } });
    await writeAudit(tx, actor, "TICKET_DELETE", "ItTicket", id, before);
    return { id };
  });
}
