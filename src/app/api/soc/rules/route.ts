import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";
import { createSocRule, deleteSocRule, getSocRule, listSocRules, updateSocRule } from "@/server/soc/rulesService";

import { audit, handle, parseBody, parseQuery } from "../system/_shared";

const text = (max: number) => z.string().trim().min(1).max(max);
const fields = z.object({
  code: text(64),
  name: text(200),
  category: text(32),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  description: text(2000),
  mitreTactic: text(100).nullish(),
  mitreTechnique: text(200).nullish(),
  mitreTechniqueId: z
    .string()
    .regex(/^T\d{4}(\.\d{3})?$/)
    .nullish(),
  wazuhRuleIds: z.array(z.string().regex(/^\d{1,8}$/)).max(200),
  conditions: text(2000),
  action: z.enum(["alert", "block", "notify"]),
  isExclusion: z.boolean().optional(),
  enabled: z.boolean().optional(),
});
const idSchema = z.object({ id: text(64) });

async function existing(id: string) {
  const rule = await getSocRule(id);
  if (!rule) throw new AppError("NOT_FOUND", "The SOC rule was not found.", 404);
  return rule;
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return apiSuccess({ rules: await listSocRules() });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const rule = await createSocRule(await parseBody(request, fields));
    await audit(user, "soc.rule.create", "SocRule", rule.id, { after: rule });
    return apiCreated(rule);
  });
}

export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { id, ...changes } = await parseBody(request, fields.partial().extend(idSchema.shape));
    const before = await existing(id);
    const rule = await updateSocRule(id, changes);
    await audit(user, "soc.rule.update", "SocRule", id, { before, after: rule });
    return apiSuccess(rule);
  });
}

export function DELETE(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { id } = parseQuery(request, idSchema);
    const before = await existing(id);
    await deleteSocRule(id);
    await audit(user, "soc.rule.delete", "SocRule", id, { before });
    return apiSuccess({ id, deleted: true });
  });
}
