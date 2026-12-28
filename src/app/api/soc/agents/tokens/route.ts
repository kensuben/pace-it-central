import { z } from "zod";

import { isValidManagerHost } from "@/app/soc/devices/enrollCommands";
import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";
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
  embedCa: z.boolean().default(true),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return upstream({ tokens: [] }, async () => ({
      tokens: await listEnrollmentTokens("limit=100"),
    }));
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
      description: input.description || undefined,
      embed_ca: input.embedCa,
    });
    await audit(user, "soc.agent.token_create", "WazuhEnrollmentToken", created.id ?? "new", {
      after: { address: input.address, ttl: input.ttl, maxUses: input.maxUses, embedCa: input.embedCa },
    });
    return apiCreated({ token: created });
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
