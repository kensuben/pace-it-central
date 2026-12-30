import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";
import {
  EXCLUSION_TEMPLATES,
  RULE_KINDS,
  TARGET_PLATFORMS,
  validateExclusionSafety,
  VALIDATION_STATUSES,
} from "@/server/soc/rulePolicy";
import {
  archiveSocRule,
  createSocRule,
  deleteOrArchiveSocRule,
  getSocRule,
  listSocRules,
  restoreSocRule,
  updateSocRule,
} from "@/server/soc/rulesService";

import { audit, handle, parseBody, parseQuery } from "../system/_shared";

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).nullish();

const fields = z.object({
  code: text(64),
  name: text(200),
  category: text(32),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  ruleKind: z.enum(RULE_KINDS).optional(),
  description: text(2000),
  mitreTactic: optText(100),
  mitreTechnique: optText(200),
  mitreTechniqueId: z
    .string()
    .regex(/^T\d{4}(\.\d{3})?$/)
    .nullish(),
  wazuhRuleIds: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(\d{1,8}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/),
    )
    .max(200),
  nativeRuleUuids: z.array(z.string().trim().min(8).max(128)).max(200).optional(),
  sourceInstance: optText(120),
  space: optText(64),
  detectorId: optText(128),
  owner: optText(120),
  targetPlatforms: z.array(z.enum(TARGET_PLATFORMS)).max(10).optional(),
  validationStatus: z.enum(VALIDATION_STATUSES).optional(),
  gapReason: optText(500),
  expiresAt: z.string().datetime().nullish(),
  changeRef: optText(120),
  approvedBy: optText(120),
  conditions: text(2000),
  action: z.enum(["alert", "block", "notify"]),
  isExclusion: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

const idSchema = z.object({ id: text(64) });
const patchActionSchema = z.object({
  id: text(64),
  operation: z.enum(["archive", "restore", "mark_validated"]),
});

async function existing(id: string) {
  const rule = await getSocRule(id);
  if (!rule) throw new AppError("NOT_FOUND", "The SOC rule was not found.", 404);
  return rule;
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
    return apiSuccess({
      rules: await listSocRules({ includeArchived }),
      templates: EXCLUSION_TEMPLATES,
    });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const body = await parseBody(request, fields);
    const safety = validateExclusionSafety({
      isExclusion: body.isExclusion,
      ruleKind: body.ruleKind,
      wazuhRuleIds: body.wazuhRuleIds,
      nativeRuleUuids: body.nativeRuleUuids,
      conditions: body.conditions,
      owner: body.owner,
      expiresAt: body.expiresAt,
      changeRef: body.changeRef,
    });
    if (!safety.valid) {
      throw new AppError("UNSAFE_EXCLUSION", safety.errors.join(" "), 400);
    }
    const rule = await createSocRule({
      ...body,
      mitreTactic: body.mitreTactic || null,
      mitreTechnique: body.mitreTechnique || null,
      mitreTechniqueId: body.mitreTechniqueId || null,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      approvedBy: body.isExclusion ? (body.approvedBy || user.username) : body.approvedBy,
    });
    await audit(user, "soc.rule.create", "SocRule", rule.id, { after: rule });
    return apiCreated(rule);
  });
}

export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { id, ...changes } = await parseBody(request, fields.partial().extend(idSchema.shape));
    const before = await existing(id);

    const isExcl = changes.isExclusion ?? before.isExclusion;
    const kind = changes.ruleKind ?? before.ruleKind;
    if (isExcl || kind === "EXCLUSION") {
      const safety = validateExclusionSafety({
        isExclusion: isExcl,
        ruleKind: kind,
        wazuhRuleIds: changes.wazuhRuleIds ?? before.wazuhRuleIds,
        nativeRuleUuids: changes.nativeRuleUuids ?? before.nativeRuleUuids,
        conditions: changes.conditions ?? before.conditions,
        owner: changes.owner ?? before.owner,
        expiresAt: changes.expiresAt !== undefined ? changes.expiresAt : before.expiresAt,
        changeRef: changes.changeRef ?? before.changeRef,
      });
      if (!safety.valid) {
        throw new AppError("UNSAFE_EXCLUSION", safety.errors.join(" "), 400);
      }
    }

    const rule = await updateSocRule(
      id,
      {
        ...changes,
        ...(changes.expiresAt !== undefined
          ? { expiresAt: changes.expiresAt ? new Date(changes.expiresAt) : null }
          : {}),
      },
      before,
    );
    await audit(user, "soc.rule.update", "SocRule", id, { before, after: rule });
    return apiSuccess(rule);
  });
}

export function PATCH(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { id, operation } = await parseBody(request, patchActionSchema);
    const before = await existing(id);
    let rule;
    if (operation === "archive") {
      rule = await archiveSocRule(id);
    } else if (operation === "restore") {
      rule = await restoreSocRule(id);
    } else {
      rule = await updateSocRule(
        id,
        { validationStatus: "VALIDATED", lastTestedAt: new Date(), gapReason: null },
        before,
      );
    }
    await audit(user, `soc.rule.${operation}`, "SocRule", id, { before, after: rule });
    return apiSuccess(rule);
  });
}

export function DELETE(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { id } = parseQuery(request, idSchema);
    const before = await existing(id);
    const { rule, archived } = await deleteOrArchiveSocRule(id);
    await audit(user, archived ? "soc.rule.archive" : "soc.rule.delete", "SocRule", id, { before });
    return apiSuccess({ id, deleted: !archived, archived, rule });
  });
}
