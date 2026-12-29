import { z } from "zod";

import { isValidAgentName, isValidManagerHost } from "@/app/soc/devices/enrollCommands";
import { requireAuth, requireRole } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";
import {
  formatTokenDescription,
  processEnrollmentTokens,
} from "@/server/soc/enrollmentTokenUtils";
import {
  createEnrollmentToken,
  deleteEnrollmentToken,
  listEnrollmentTokens,
} from "@/server/soc/wazuhClient";

import { audit, handle, parseBody, parseQuery, upstream } from "../../system/_shared";

const tokenIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/, "Invalid token ID.");

const createTokenSchema = z.object({
  address: z.string().trim().refine(isValidManagerHost, "Enter a valid Manager hostname or IP address."),
  ttl: z
    .string()
    .trim()
    .regex(/^\d{1,4}[mhd]$/, "TTL must be e.g. 30m, 12h, or 7d.")
    .default("12h"),
  maxUses: z.coerce.number().int().min(0).max(10_000).default(1),
  description: z.string().trim().max(200).optional(),
  agentName: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || isValidAgentName(v), "Invalid agent name."),
  embedCa: z.boolean().default(true),
});

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireAuth(request);
    return upstream({ tokens: [], prunedCount: 0 }, async () => {
      const rawTokens = await listEnrollmentTokens("limit=100");
      const auditAgentNames = new Map<string, string>();
      try {
        const logs = await getPrismaClient().auditLog.findMany({
          where: { action: "soc.agent.token_create" },
          orderBy: { timestamp: "desc" },
          take: 200,
          select: { entityId: true, afterJson: true },
        });
        for (const log of logs) {
          if (!log.entityId || auditAgentNames.has(log.entityId)) continue;
          const after = log.afterJson as { agentName?: unknown } | null;
          if (typeof after?.agentName === "string" && after.agentName.trim()) {
            auditAgentNames.set(log.entityId, after.agentName.trim());
          }
        }
      } catch {
        // Best-effort lookup so isolated tests or transient DB errors do not block listing.
      }

      const { visible, staleExpired } = processEnrollmentTokens(rawTokens, {
        auditAgentNames,
      });

      let prunedCount = 0;
      if (user.role === "ADMIN" && staleExpired.length > 0) {
        const results = await Promise.allSettled(
          staleExpired.map((tk) => deleteEnrollmentToken(tk.id)),
        );
        const tokenIds: string[] = [];
        results.forEach((result, index) => {
          if (result.status === "fulfilled") {
            prunedCount += 1;
            tokenIds.push(staleExpired[index].id);
          }
        });
        if (prunedCount > 0) {
          try {
            await audit(user, "soc.agent.token_auto_prune", "WazuhEnrollmentToken", "expired", {
              after: { prunedCount, tokenIds },
            });
          } catch {
            // Best-effort audit logging for automatic cleanup.
          }
        }
      }

      return { tokens: visible, prunedCount };
    });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const input = await parseBody(request, createTokenSchema);
    const created = await createEnrollmentToken({
      address: input.address,
      ttl: input.ttl,
      max_uses: input.maxUses,
      description: formatTokenDescription(input.agentName, input.description),
      embed_ca: input.embedCa,
    });
    await audit(user, "soc.agent.token_create", "WazuhEnrollmentToken", created.id ?? "new", {
      after: {
        address: input.address,
        ttl: input.ttl,
        maxUses: input.maxUses,
        embedCa: input.embedCa,
        agentName: input.agentName || undefined,
      },
    });
    return apiCreated({
      token: {
        ...created,
        agentName: input.agentName || null,
        note: input.description || null,
        status: "active",
      },
    });
  });
}

export function DELETE(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { tokenId } = parseQuery(request, z.object({ tokenId: tokenIdSchema }));
    await deleteEnrollmentToken(tokenId);
    await audit(user, "soc.agent.token_delete", "WazuhEnrollmentToken", tokenId);
    return apiSuccess({ tokenId, deleted: true });
  });
}
