export interface RuleForm {
  code: string;
  name: string;
  category: string;
  severity: string;
  description: string;
  mitreTactic: string;
  mitreTechnique: string;
  mitreTechniqueId: string;
  wazuhRuleIds: string;
  conditions: string;
  action: string;
  isExclusion: boolean;
  enabled: boolean;
}

type RuleLike = Omit<
  RuleForm,
  "wazuhRuleIds" | "mitreTactic" | "mitreTechnique" | "mitreTechniqueId"
> & {
  wazuhRuleIds: string[];
  mitreTactic: string | null;
  mitreTechnique: string | null;
  mitreTechniqueId: string | null;
};

export function ruleToForm(rule?: RuleLike): RuleForm {
  return {
    code: rule?.code ?? "",
    name: rule?.name ?? "",
    category: rule?.category ?? "",
    severity: rule?.severity ?? "medium",
    description: rule?.description ?? "",
    mitreTactic: rule?.mitreTactic ?? "",
    mitreTechnique: rule?.mitreTechnique ?? "",
    mitreTechniqueId: rule?.mitreTechniqueId ?? "",
    wazuhRuleIds: rule?.wazuhRuleIds.join(", ") ?? "",
    conditions: rule?.conditions ?? "",
    action: rule?.action ?? "alert",
    isExclusion: rule?.isExclusion ?? false,
    enabled: rule?.enabled ?? true,
  };
}

/** Form strings to the API body: empty MITRE fields become null, IDs become a list. */
export function parseRuleForm(form: RuleForm) {
  return {
    ...form,
    mitreTactic: form.mitreTactic.trim() || null,
    mitreTechnique: form.mitreTechnique.trim() || null,
    mitreTechniqueId: form.mitreTechniqueId.trim() || null,
    wazuhRuleIds: form.wazuhRuleIds.split(/[\s,]+/).filter(Boolean),
  };
}
