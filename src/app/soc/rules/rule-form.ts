import type { TargetPlatform } from "@/server/soc/rulePolicy";

export interface RuleForm {
  code: string;
  name: string;
  category: string;
  severity: string;
  ruleKind: string;
  description: string;
  mitreTactic: string;
  mitreTechnique: string;
  mitreTechniqueId: string;
  wazuhRuleIds: string;
  nativeRuleUuids: string;
  owner: string;
  targetPlatforms: TargetPlatform[];
  validationStatus: string;
  gapReason: string;
  expiresAt: string;
  changeRef: string;
  conditions: string;
  action: string;
  isExclusion: boolean;
  enabled: boolean;
}

type RuleLike = {
  code: string;
  name: string;
  category: string;
  severity: string;
  ruleKind?: string;
  description: string;
  mitreTactic: string | null;
  mitreTechnique: string | null;
  mitreTechniqueId: string | null;
  wazuhRuleIds: string[];
  nativeRuleUuids?: string[];
  owner?: string | null;
  targetPlatforms?: string[];
  validationStatus?: string;
  gapReason?: string | null;
  expiresAt?: Date | string | null;
  changeRef?: string | null;
  conditions: string;
  action: string;
  isExclusion: boolean;
  enabled: boolean;
};

function toDateTimeLocal(value?: Date | string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

export function ruleToForm(rule?: RuleLike): RuleForm {
  return {
    code: rule?.code ?? "",
    name: rule?.name ?? "",
    category: rule?.category ?? "",
    severity: rule?.severity ?? "medium",
    ruleKind: rule?.ruleKind ?? (rule?.isExclusion ? "EXCLUSION" : "DETECTION"),
    description: rule?.description ?? "",
    mitreTactic: rule?.mitreTactic ?? "",
    mitreTechnique: rule?.mitreTechnique ?? "",
    mitreTechniqueId: rule?.mitreTechniqueId ?? "",
    wazuhRuleIds: rule?.wazuhRuleIds.join(", ") ?? "",
    nativeRuleUuids: rule?.nativeRuleUuids?.join(", ") ?? "",
    owner: rule?.owner ?? "",
    targetPlatforms: (rule?.targetPlatforms ?? []) as TargetPlatform[],
    validationStatus: rule?.validationStatus ?? "MAPPED",
    gapReason: rule?.gapReason ?? "",
    expiresAt: toDateTimeLocal(rule?.expiresAt),
    changeRef: rule?.changeRef ?? "",
    conditions: rule?.conditions ?? "",
    action: rule?.action ?? "alert",
    isExclusion: rule?.isExclusion ?? false,
    enabled: rule?.enabled ?? true,
  };
}

/** Form strings to the API body: empty optional fields become null, lists split cleanly. */
export function parseRuleForm(form: RuleForm) {
  return {
    code: form.code.trim(),
    name: form.name.trim(),
    category: form.category.trim(),
    severity: form.severity,
    ruleKind: form.isExclusion ? "EXCLUSION" : form.ruleKind || "DETECTION",
    description: form.description.trim(),
    mitreTactic: form.mitreTactic.trim() || null,
    mitreTechnique: form.mitreTechnique.trim() || null,
    mitreTechniqueId: form.mitreTechniqueId.trim() || null,
    wazuhRuleIds: form.wazuhRuleIds.split(/[\s,]+/).filter(Boolean),
    nativeRuleUuids: form.nativeRuleUuids.split(/[\s,]+/).filter(Boolean),
    owner: form.owner.trim() || null,
    targetPlatforms: form.targetPlatforms,
    validationStatus: form.validationStatus || "MAPPED",
    gapReason: form.gapReason.trim() || null,
    expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
    changeRef: form.changeRef.trim() || null,
    conditions: form.conditions.trim(),
    action: form.action,
    isExclusion: form.isExclusion,
    enabled: form.enabled,
  };
}
