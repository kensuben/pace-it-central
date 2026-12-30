import { z } from "zod";

export const RULE_KINDS = ["DETECTION", "CORRELATION", "EXCLUSION", "HEALTH"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export const VALIDATION_STATUSES = ["MAPPED", "READY", "VALIDATED", "GAP"] as const;
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number];

export const TARGET_PLATFORMS = [
  "AD",
  "Ubuntu",
  "Windows",
  "Hyper-V",
  "M365",
  "Edge",
  "App",
] as const;
export type TargetPlatform = (typeof TARGET_PLATFORMS)[number];

export const P1_BYPASS_RULE_LEVEL = 15;

export const exclusionConditionsSchema = z.strictObject({
  srcIps: z.array(z.string().trim().min(1)).max(200).optional(),
  agentIds: z.array(z.string().trim().min(1)).max(200).optional(),
  ruleIds: z.array(z.string().trim().min(1)).max(200).optional(),
  nativeRuleUuids: z.array(z.string().trim().min(1)).max(200).optional(),
});

const OVERLY_BROAD_VALUES = new Set([
  "*",
  "all",
  "any",
  "root",
  "admin",
  "administrator",
  "0.0.0.0",
  "0.0.0.0/0",
  "::/0",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
]);

export interface ExclusionSafetyInput {
  isExclusion?: boolean;
  ruleKind?: string;
  wazuhRuleIds: string[];
  nativeRuleUuids?: string[];
  conditions: string;
  owner?: string | null;
  expiresAt?: string | Date | null;
  changeRef?: string | null;
}

export interface ExclusionSafetyResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/** Rejects overly broad exclusions (wildcards, root/admin, RFC1918 subnets, empty criteria). */
export function validateExclusionSafety(input: ExclusionSafetyInput): ExclusionSafetyResult {
  const isExclusion = input.isExclusion === true || input.ruleKind === "EXCLUSION";
  if (!isExclusion) return { valid: true, errors: [], warnings: [] };

  const errors: string[] = [];
  const warnings: string[] = [];
  const hasRuleIds =
    input.wazuhRuleIds.length > 0 || (input.nativeRuleUuids?.length ?? 0) > 0;
  let parsedJson: z.infer<typeof exclusionConditionsSchema> | null = null;
  const trimmedCond = input.conditions.trim();

  if (trimmedCond.startsWith("{")) {
    try {
      const res = exclusionConditionsSchema.safeParse(JSON.parse(trimmedCond));
      if (!res.success) {
        errors.push(`Invalid JSON conditions: ${res.error.issues[0]?.message ?? "unknown error"}`);
      } else {
        parsedJson = res.data;
      }
    } catch {
      errors.push("Exclusion conditions JSON is malformed.");
    }
  }

  const allValues = [
    ...(parsedJson?.srcIps ?? []),
    ...(parsedJson?.agentIds ?? []),
    ...(parsedJson?.ruleIds ?? []),
    ...(parsedJson?.nativeRuleUuids ?? []),
    ...input.wazuhRuleIds,
    ...(input.nativeRuleUuids ?? []),
  ];

  const hasCriteria = hasRuleIds || allValues.length > 0;
  if (!hasCriteria) {
    errors.push(
      "Controlled exclusion must specify at least one concrete rule ID, UUID, agentId, or srcIp.",
    );
  }

  for (const raw of allValues) {
    const val = raw.trim().toLowerCase();
    if (OVERLY_BROAD_VALUES.has(val) || val.includes("*")) {
      errors.push(`Overly broad exclusion value rejected: "${raw}".`);
    }
  }

  if (!input.owner?.trim()) {
    warnings.push("Assign an owner to track accountability.");
  }
  if (!input.expiresAt) {
    warnings.push("No expiry set — recommended to expire with change window.");
  }
  if (!input.changeRef?.trim()) {
    warnings.push("No change ticket reference (e.g. CHG-xxx) attached.");
  }

  return { valid: errors.length === 0, errors, warnings };
}

export interface EvaluableRule {
  id: string;
  code: string;
  enabled: boolean;
  isExclusion: boolean;
  ruleKind?: string;
  wazuhRuleIds: string[];
  nativeRuleUuids?: string[];
  conditions: string;
  expiresAt?: Date | string | null;
  archivedAt?: Date | string | null;
}

export interface EvaluableAlert {
  ruleId: string | null;
  ruleLevel: number;
  srcIp: string | null;
  agentId: string | null;
}

export type ExclusionEvalResult =
  | { action: "NONE" }
  | { action: "EXCLUDED"; rule: EvaluableRule }
  | { action: "BYPASSED_P1"; rule: EvaluableRule; reason: string };

/** Conjunctive AND match supporting both numeric Wazuh IDs and Wazuh 5.0 UUID rule IDs. */
export function matchesControlledRule(alert: EvaluableAlert, rule: EvaluableRule, now = new Date()): boolean {
  if (!rule.enabled) return false;
  if (!rule.isExclusion && rule.ruleKind !== "EXCLUSION") return false;
  if (rule.archivedAt) return false;
  if (rule.expiresAt) {
    const exp = new Date(rule.expiresAt);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime()) return false;
  }

  const criteria: [string[], string | null][] = [];
  const combinedRuleIds = [...rule.wazuhRuleIds, ...(rule.nativeRuleUuids ?? [])];
  if (combinedRuleIds.length > 0) criteria.push([combinedRuleIds, alert.ruleId]);

  const trimmed = rule.conditions.trim();
  if (trimmed.startsWith("{")) {
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      return false;
    }
    const parsed = exclusionConditionsSchema.safeParse(json);
    if (!parsed.success) return false;
    const { srcIps, agentIds, ruleIds, nativeRuleUuids } = parsed.data;
    if (srcIps?.length) criteria.push([srcIps, alert.srcIp]);
    if (agentIds?.length) criteria.push([agentIds, alert.agentId]);
    const jsonRuleIds = [...(ruleIds ?? []), ...(nativeRuleUuids ?? [])];
    if (jsonRuleIds.length) criteria.push([jsonRuleIds, alert.ruleId]);
  }

  return criteria.length > 0 && criteria.every(([allowed, value]) => value !== null && allowed.includes(value));
}

/**
 * Evaluates controlled exclusions in order:
 * - Skips disabled, archived, or expired exclusions.
 * - NEVER suppresses P1/CRITICAL alerts (`ruleLevel >= 15`); returns BYPASSED_P1 instead.
 */
export function evaluateExclusionForAlert(
  alert: EvaluableAlert,
  rules: readonly EvaluableRule[],
  now = new Date(),
): ExclusionEvalResult {
  const matched = rules.find((rule) => matchesControlledRule(alert, rule, now));
  if (!matched) return { action: "NONE" };
  if (alert.ruleLevel >= P1_BYPASS_RULE_LEVEL) {
    return {
      action: "BYPASSED_P1",
      rule: matched,
      reason: `Exclusion ${matched.code} matched but was bypassed by P1/CRITICAL guardrail (level ${alert.ruleLevel}).`,
    };
  }
  return { action: "EXCLUDED", rule: matched };
}

export interface ExclusionTemplate {
  id: string;
  codePrefix: string;
  name: string;
  category: string;
  description: string;
  defaultHours: number;
  conditionsTemplate: string;
}

export const EXCLUSION_TEMPLATES: readonly ExclusionTemplate[] = [
  {
    id: "EX-01",
    codePrefix: "EX-01",
    name: "Planned Deployment (FIM)",
    category: "deployment",
    description: "Suppress expected FIM noise during an approved deployment window. Still alerts on unexpected privilege grants or P1.",
    defaultHours: 4,
    conditionsTemplate: JSON.stringify({ agentIds: ["001"], ruleIds: ["100500"] }),
  },
  {
    id: "EX-02",
    codePrefix: "EX-02",
    name: "SSH Key Rotation",
    category: "key_rotation",
    description: "Skip AI triage for approved SSH key rotation on specific target host(s) within change window.",
    defaultHours: 2,
    conditionsTemplate: JSON.stringify({ agentIds: ["001"], srcIps: ["192.168.250.20"] }),
  },
  {
    id: "EX-03",
    codePrefix: "EX-03",
    name: "Scheduled Maintenance",
    category: "maintenance",
    description: "Temporarily pause per-host heartbeat/noise alerts during planned reboot or OS upgrade. Re-alerts automatically once expired.",
    defaultHours: 6,
    conditionsTemplate: JSON.stringify({ agentIds: ["001"], ruleIds: ["100017"] }),
  },
  {
    id: "EX-04",
    codePrefix: "EX-04",
    name: "Backup Job Window",
    category: "backup",
    description: "Coalesce expected backup file activity for scoped backup service host. Does not suppress ransomware/tamper P1 alerts.",
    defaultHours: 8,
    conditionsTemplate: JSON.stringify({ agentIds: ["001"], srcIps: ["192.168.250.30"] }),
  },
];

export interface CatalogRuleSeed {
  code: string;
  name: string;
  category: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  ruleKind: RuleKind;
  description: string;
  mitreTactic: string | null;
  mitreTechnique: string | null;
  mitreTechniqueId: string | null;
  wazuhRuleIds: string[];
  nativeRuleUuids: string[];
  targetPlatforms: TargetPlatform[];
  conditions: string;
  action: "alert" | "block" | "notify";
  owner: string;
  validationStatus: ValidationStatus;
  gapReason: string | null;
}

/** Revised 4 baseline rules + Release A operational & detection catalog (no auto-UUID fabrication). */
export const RELEASE_A_RULE_CATALOG: readonly CatalogRuleSeed[] = [
  {
    code: "SOC-AL-001",
    name: "Direct local root login / abnormal privilege login",
    category: "abnormal_login",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Separates direct root login from sudo/su/console/service logins. P2 when out-of-policy; P1 if active hijack evidence exists.",
    mitreTactic: "Privilege Escalation",
    mitreTechnique: "Valid Accounts: Local Accounts",
    mitreTechniqueId: "T1078.003",
    wazuhRuleIds: ["100401"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows"],
    conditions: "Separate direct root, sudo, su, console, and service accounts. Verify change window & MFA.",
    action: "alert",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-BF-001",
    name: "SSH brute-force & password spraying",
    category: "brute_force",
    severity: "high",
    ruleKind: "CORRELATION",
    description: "Parent rule T1110; distinguish password guessing (T1110.001) from password spraying (T1110.003) without duplicating cases.",
    mitreTactic: "Credential Access",
    mitreTechnique: "Brute Force",
    mitreTechniqueId: "T1110",
    wazuhRuleIds: ["100300"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "Edge"],
    conditions: "Threshold 8 failed logins / 5m per source+target. Deduplicate replayed events before counting.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-FIM-001",
    name: "Account database file change (/etc/passwd, /etc/shadow)",
    category: "file_integrity",
    severity: "medium",
    ruleKind: "DETECTION",
    description: "Raw FIM event only. Do NOT auto-tag T1098 on benign password updates; correlate user creation (T1136.001) or group add (T1098.007).",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: ["100500", "100501"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Correlate with useradd/usermod/passwd audit logs before escalating to persistence incident.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-PE-001",
    name: "Sudoers configuration change & abuse (DET0052)",
    category: "privilege_escalation",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Covers /etc/sudoers and /etc/sudoers.d/*. Distinguishes comment edit vs permission change vs immediate sudo usage.",
    mitreTactic: "Privilege Escalation",
    mitreTechnique: "Sudo and Sudo Caching",
    mitreTechniqueId: "T1548.003",
    wazuhRuleIds: ["100502"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "FIM change alone is a configuration signal; escalate when followed by privilege grant usage.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "OBS-01",
    name: "Agent heartbeat lost / silent host",
    category: "observability",
    severity: "high",
    ruleKind: "HEALTH",
    description: "Operational visibility rule (no ATT&CK tag). Triggers when an agent stops reporting metrics/heartbeat past threshold.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: ["100017"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "Hyper-V"],
    conditions: "Ops rule only; never tag T1685 without tamper evidence. Auto-tracked by hostHealthAlertService.",
    action: "notify",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "OBS-02",
    name: "Host resource saturation (CPU / RAM / Disk)",
    category: "observability",
    severity: "high",
    ruleKind: "HEALTH",
    description: "Tracks CPU/RAM/Disk (max of / and /var/lib/docker) warning (level 10) and critical (level 14) thresholds.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: ["100011", "100012", "100013", "100014", "100015", "100016"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "Hyper-V"],
    conditions: "Thresholds read live from Admin -> Settings -> Thresholds (60s cache).",
    action: "notify",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "IAM-01",
    name: "Privileged account or group membership added",
    category: "identity",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Pilot rule for end-to-end verification: tracks who added whom into privileged groups (sudo/Domain Admins) with change ticket check.",
    mitreTactic: "Persistence",
    mitreTechnique: "Account Manipulation: Additional Cloud/Local Roles",
    mitreTechniqueId: "T1098.007",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["AD", "Ubuntu", "Windows"],
    conditions: "Verify actor, target account, group, host, and approved change reference.",
    action: "notify",
    owner: "IT Manager",
    validationStatus: "GAP",
    gapReason: "Awaiting AD / Linux auditd detector UUID binding in Wazuh 5.0.",
  },
  {
    code: "IAM-02",
    name: "Successful login immediately after brute-force failures",
    category: "identity",
    severity: "critical",
    ruleKind: "CORRELATION",
    description: "Correlates same user + same source session only (never across unrelated NAT users) after multiple failures.",
    mitreTactic: "Initial Access",
    mitreTechnique: "Valid Accounts",
    mitreTechniqueId: "T1078",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["AD", "Ubuntu", "Windows", "M365"],
    conditions: "Strict match on identical principal + session/host; prevent false NAT correlation.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting correlation window binding on event stream.",
  },
  {
    code: "LIN-01",
    name: "Local account created (useradd / adduser)",
    category: "persistence",
    severity: "medium",
    ruleKind: "DETECTION",
    description: "Detects local account creation with supporting audit evidence distinct from password rotation.",
    mitreTactic: "Persistence",
    mitreTechnique: "Create Account: Local Account",
    mitreTechniqueId: "T1136.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows"],
    conditions: "Verify change request or provisioning automation actor.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Awaiting auditd / Wazuh 5.0 rule UUID mapping.",
  },
  {
    code: "DEF-01",
    name: "Security tool / agent tamper or impairment (DET0497)",
    category: "defense_impairment",
    severity: "critical",
    ruleKind: "DETECTION",
    description: "Mapped to Defense Impairment (TA0112, ATT&CK v19+/v20.2). Only fires with active tamper/stop evidence, not benign reboots.",
    mitreTactic: "Defense Impairment",
    mitreTechnique: "Impair Defenses: Disable or Modify Tools",
    mitreTechniqueId: "T1562.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows"],
    conditions: "Require explicit service stop/uninstall/config tamper signal.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting tamper detector verification in Wazuh 5.0.",
  },
  {
    code: "LOG-01",
    name: "Security log clearing or truncation",
    category: "defense_impairment",
    severity: "critical",
    ruleKind: "DETECTION",
    description: "Detects audit/syslog/Windows Event Log clearing mapped to Defense Impairment (TA0112).",
    mitreTactic: "Defense Impairment",
    mitreTechnique: "Indicator Removal: Clear Windows/Linux Logs",
    mitreTechniqueId: "T1070.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "AD"],
    conditions: "Exclude approved logrotate events with matching systemd timer.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting EventID 1102 / audit log clear rule binding.",
  },
];
