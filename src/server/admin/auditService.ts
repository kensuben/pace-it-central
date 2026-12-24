import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";

const filter = z.string().trim().max(200).optional();

export const auditQuerySchema = z.object({
  action: filter,
  entityType: filter,
  actorUserId: filter,
  search: filter,
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const SENSITIVE_KEY = /password|secret|token|api_?key|webhook_?url|passwordhash/i;

/** Defence in depth: entries written elsewhere must not leak credentials through the viewer. */
export function redact(value: unknown, key = ""): unknown {
  if (typeof value === "string") return SENSITIVE_KEY.test(key) ? "[redacted]" : value;
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  }
  return value;
}

export async function listAuditLogs(input: unknown) {
  const { action, entityType, actorUserId, search, page, limit } = auditQuerySchema.parse(input);
  const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });
  const where: Prisma.AuditLogWhereInput = {
    action: action ? contains(action) : undefined,
    entityType: entityType || undefined,
    actorUserId: actorUserId || undefined,
    OR: search
      ? [
          { action: contains(search) },
          { entityType: contains(search) },
          { entityId: contains(search) },
          { actorId: contains(search) },
          { actorUser: { is: { username: contains(search) } } },
          { actorUser: { is: { name: contains(search) } } },
        ]
      : undefined,
  };
  const db = getPrismaClient();
  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: [{ timestamp: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: { actorUser: { select: { username: true, name: true } } },
    }),
    db.auditLog.count({ where }),
  ]);
  const items = rows.map((row) => ({
    ...row,
    beforeJson: redact(row.beforeJson),
    afterJson: redact(row.afterJson),
  }));
  return { items, total, page, limit };
}
