import { z } from "zod";

import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { simulateExclusionImpact } from "@/server/soc/rulesService";

import { handle, parseBody } from "../../system/_shared";

const schema = z.object({
  code: z.string().trim().max(64).optional(),
  wazuhRuleIds: z.array(z.string().trim()).max(200).default([]),
  nativeRuleUuids: z.array(z.string().trim()).max(200).optional(),
  conditions: z.string().trim().max(2000).default(""),
  owner: z.string().trim().max(120).nullish(),
  expiresAt: z.string().datetime().nullish(),
  changeRef: z.string().trim().max(120).nullish(),
  days: z.coerce.number().int().min(1).max(30).default(14),
});

export function POST(request: Request) {
  return handle(async () => {
    await requireRole(["ADMIN", "SOC_ANALYST"], request);
    const body = await parseBody(request, schema);
    return apiSuccess(await simulateExclusionImpact(body));
  });
}
