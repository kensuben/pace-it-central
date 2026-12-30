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
  release?: "A" | "B" | "C";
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

/**
 * Full official PACE 30-rule CSV catalog (13 Release A + 12 Release B + 5 Release C)
 * plus operational OBS-03 (CPU/RAM/Disk resource saturation). No fake Wazuh UUIDs fabricated.
 */
export const PACE_RULE_CATALOG: readonly CatalogRuleSeed[] = [
  // ---- Release A (13 official CSV rules + OBS-03) ----
  {
    code: "SOC-AL-001",
    release: "A",
    name: "Direct local root session",
    category: "abnormal_login",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Separates direct root login from sudo/su/console/service jobs. P2 when out-of-policy; P1 if active hijack evidence exists.",
    mitreTactic: "Privilege Escalation",
    mitreTechnique: "Valid Accounts: Local Accounts",
    mitreTechniqueId: "T1078.003",
    wazuhRuleIds: ["100401"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Match sshd accepted + session on same host within 2m. Exclude sudo, su, and service jobs.",
    action: "alert",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-BF-001",
    release: "A",
    name: "SSH password guessing (brute force)",
    category: "brute_force",
    severity: "medium",
    ruleKind: "CORRELATION",
    description: "Threshold >=8 failed passwords for one user on one host from one source within 5m. Deduplicates replayed events.",
    mitreTactic: "Credential Access",
    mitreTechnique: "Brute Force: Password Guessing",
    mitreTechniqueId: "T1110.001",
    wazuhRuleIds: ["100300"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "PACE-BF-001A counts (source.ip, user.name, wazuh.agent.id) >= 8 failures / 5m. Separate PAM/AD outage errors.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-FIM-001",
    release: "A",
    name: "Account database modified (/etc/passwd, /etc/shadow, /etc/group, /etc/gshadow)",
    category: "file_integrity",
    severity: "medium",
    ruleKind: "DETECTION",
    description: "Raw account file observation only. Do NOT auto-tag T1098; correlate user creation to LIN-02 and group add to IAM-01. Never store password hashes.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: ["100500", "100501"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Compare action type, account, UID, and process within 2m. Keep benign password updates as history.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "SOC-PE-001",
    release: "A",
    name: "Sudoers privilege change & abuse (DET0052)",
    category: "privilege_escalation",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Covers /etc/sudoers and /etc/sudoers.d/*. Separates comment edits from permission grants; correlates grant + sudo execution within 15m.",
    mitreTactic: "Privilege Escalation",
    mitreTechnique: "Abuse Elevation Control Mechanism: Sudo and Sudo Caching",
    mitreTechniqueId: "T1548.003",
    wazuhRuleIds: ["100502"],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "FIM change alone is a configuration signal; escalate when followed by privilege execution within 15m.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "LIN-01",
    release: "A",
    name: "SSH authorized_keys added",
    category: "persistence",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Detects new SSH key fingerprint added outside approved baseline per account and host. Store fingerprint only.",
    mitreTactic: "Persistence",
    mitreTechnique: "Account Manipulation: SSH Authorized Keys",
    mitreTechniqueId: "T1098.004",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Correlate subsequent SSH login with same key fingerprint within 24h if logged.",
    action: "notify",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Awaiting Wazuh 5.0 detector UUID binding for authorized_keys FIM/audit.",
  },
  {
    code: "LIN-02",
    release: "A",
    name: "Local account created (useradd / adduser)",
    category: "persistence",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Detects local account creation outside approved workflow, prioritizing interactive shell or privileged UID.",
    mitreTactic: "Persistence",
    mitreTechnique: "Create Account: Local Account",
    mitreTechniqueId: "T1136.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Verify package manager service accounts, actor, and approved change reference.",
    action: "notify",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Awaiting Wazuh 5.0 detector UUID binding for useradd/adduser audit.",
  },
  {
    code: "IAM-01",
    release: "A",
    name: "Privileged group membership added",
    category: "identity",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Pilot rule: tracks adding members into privileged groups via AD/Windows 4728/4732/4756 or Linux audit group. Separates local vs domain.",
    mitreTactic: "Persistence",
    mitreTechnique: "Account Manipulation: Additional Cloud/Local Roles",
    mitreTechniqueId: "T1098.007",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["AD", "Ubuntu", "Windows"],
    conditions: "Verify grantor, grantee, effective group SID/ID, and time-bound change ticket.",
    action: "notify",
    owner: "IT Manager",
    validationStatus: "GAP",
    gapReason: "Awaiting AD 4728/4732/4756 & Linux auditd detector UUID binding.",
  },
  {
    code: "IAM-02",
    release: "A",
    name: "Successful login after brute-force failures",
    category: "identity",
    severity: "high",
    ruleKind: "CORRELATION",
    description: "After >=8 failures for exact same (source.ip, user.name, wazuh.agent.id), flags a success on that exact tuple within 15m (never mixes NAT users).",
    mitreTactic: "Credential Access",
    mitreTechnique: "Brute Force: Password Guessing",
    mitreTechniqueId: "T1110.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Edge", "AD"],
    conditions: "PACE-IAM-02 correlates failure>=8 and later success on identical source.ip + user.name + wazuh.agent.id within 15m.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "WIN-01",
    release: "A",
    name: "Windows Security Event Log cleared (Event 1102)",
    category: "defense_impairment",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Detects Event ID 1102 clearing the Windows Security log under Defense Impairment (TA0112, ATT&CK v20.2).",
    mitreTactic: "Defense Impairment",
    mitreTechnique: "Disable or Modify Tools: Clear Windows Event Logs",
    mitreTechniqueId: "T1685.005",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Windows", "AD"],
    conditions: "Correlate host, SID, logon ID, and approved maintenance window. Cross-check off-host logs.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting Windows Security Event 1102 detector UUID binding.",
  },
  {
    code: "DEF-01",
    release: "A",
    name: "Security tool / agent tamper or impairment (DET0497)",
    category: "defense_impairment",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Mapped to Defense Impairment (TA0112, ATT&CK v20.2). Fires only with active stop/tamper evidence, never pure heartbeat loss (use OBS-01).",
    mitreTactic: "Defense Impairment",
    mitreTechnique: "Disable or Modify Tools",
    mitreTechniqueId: "T1685",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows"],
    conditions: "Require explicit service stop/uninstall/config tamper correlated with signal drop within 10m.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting tamper detector UUID binding in Wazuh 5.0.",
  },
  {
    code: "OBS-01",
    release: "A",
    name: "Monitoring heartbeat lost / silent host",
    category: "observability",
    severity: "high",
    ruleKind: "HEALTH",
    description: "Operational visibility rule (no ATT&CK tag). Triggers when an always-on host misses 3 consecutive telemetry intervals.",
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
    release: "A",
    name: "Connected source missing valid logs",
    category: "observability",
    severity: "high",
    ruleKind: "HEALTH",
    description: "Operational rule (no ATT&CK tag). Triggers when an active polled source produces zero valid events for >2 sample cycles (default 30m).",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "AD", "Edge"],
    conditions: "PACE-OBS-02 checks connected AlertSources against wazuh-events-v5-* volume; lowers coverage status on silence.",
    action: "notify",
    owner: "System Admin",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "COR-01",
    release: "A",
    name: "Unusual session followed by privilege escalation",
    category: "correlation",
    severity: "high",
    ruleKind: "CORRELATION",
    description: "Correlates VPN/SSH login session followed by IAM-01 or SOC-PE-001 on the same verified principal/host within 30m. Inherits child ATT&CK mappings.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "AD", "Edge"],
    conditions: "PACE-COR-01 checks privilege findings against prior 30m authentication success on same host/principal.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "OBS-03",
    release: "A",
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
  // ---- Release B (12 official CSV rules) ----
  {
    code: "IAM-03",
    release: "B",
    name: "Password spraying suspicion",
    category: "identity",
    severity: "high",
    ruleKind: "CORRELATION",
    description: ">=10 distinct accounts in 10m with <=3 failures per account from the same verified source and host/service.",
    mitreTactic: "Credential Access",
    mitreTechnique: "Brute Force: Password Spraying",
    mitreTechniqueId: "T1110.003",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["AD", "Edge", "Ubuntu"],
    conditions: "PACE-BF-001B checks >=10 distinct accounts, <=3 failures/account, 10m window. Exclude classroom NAT noise.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "READY",
    gapReason: null,
  },
  {
    code: "WIN-02",
    release: "B",
    name: "RDP to critical Windows host",
    category: "lateral_movement",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Successful RDP logon (Event 4624 Type 10) from outside approved jump/admin paths.",
    mitreTactic: "Lateral Movement",
    mitreTechnique: "Remote Services: Remote Desktop Protocol",
    mitreTechniqueId: "T1021.001",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Windows", "AD"],
    conditions: "Cross-check jump host, remote support, and active VPN session.",
    action: "alert",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Missing Windows 4624 Type 10 / RDP session log source.",
  },
  {
    code: "WIN-03",
    release: "B",
    name: "Suspicious Windows scheduled task",
    category: "persistence",
    severity: "high",
    ruleKind: "DETECTION",
    description: "New or modified privileged scheduled task (Event 4698/4702) with non-standard executable path; correlate execution within 1h.",
    mitreTactic: "Persistence",
    mitreTechnique: "Scheduled Task/Job: Scheduled Task",
    mitreTechniqueId: "T1053.005",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Windows", "AD"],
    conditions: "Cross-check approved updaters and configuration management tools.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Missing Windows 4698/4702 scheduled task log source.",
  },
  {
    code: "LIN-03",
    release: "B",
    name: "Suspicious systemd service unit",
    category: "persistence",
    severity: "high",
    ruleKind: "DETECTION",
    description: "New or modified systemd unit outside baseline activated within 30m on the same host.",
    mitreTactic: "Persistence",
    mitreTechnique: "Create or Modify System Process: Systemd Service",
    mitreTechniqueId: "T1543.002",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Verify package manager updates and release deployment schedule.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Awaiting systemd unit FIM/journald detector UUID binding.",
  },
  {
    code: "LIN-04",
    release: "B",
    name: "Unauthorized cron job change",
    category: "persistence",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Privileged cron job created or altered outside owned baseline per host, user, and job.",
    mitreTactic: "Persistence",
    mitreTechnique: "Scheduled Task/Job: Cron",
    mitreTechniqueId: "T1053.003",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu"],
    conditions: "Cross-check scheduled backup jobs and approved ops timers.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Awaiting cron FIM/audit detector UUID binding.",
  },
  {
    code: "BKP-01",
    release: "B",
    name: "Recovery capability impaired (backup deletion/disable)",
    category: "backup",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Bulk deletion of restore points or backup policy disabled outside change window. Escalate to P1 on active destruction.",
    mitreTactic: "Impact",
    mitreTechnique: "Inhibit System Recovery",
    mitreTechniqueId: "T1490",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Hyper-V", "Windows", "Ubuntu"],
    conditions: "Verify retention policy and immutable/off-host copy availability.",
    action: "notify",
    owner: "IT Manager",
    validationStatus: "GAP",
    gapReason: "Missing Backup & Hyper-V audit log source.",
  },
  {
    code: "BKP-02",
    release: "B",
    name: "Backup RPO exceeded",
    category: "backup",
    severity: "high",
    ruleKind: "HEALTH",
    description: "Operational rule (no ATT&CK tag). Time since last verified backup exceeded approved service RPO.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Hyper-V", "Windows", "Ubuntu"],
    conditions: "If RPO is unset, open configuration task. Verify restore test status.",
    action: "notify",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Missing Backup schedule & job status feed.",
  },
  {
    code: "ENC-01",
    release: "B",
    name: "Suspected data encryption / ransomware activity",
    category: "endpoint",
    severity: "high",
    ruleKind: "CORRELATION",
    description: "File change rate exceeds host-group p99 within 5m paired with encryption/EDR alert evidence. Never infer from rename alone.",
    mitreTactic: "Impact",
    mitreTechnique: "Data Encrypted for Impact",
    mitreTechniqueId: "T1486",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Windows", "Ubuntu"],
    conditions: "Exclude sync, backup, and migrations. Requires 14d representative baseline.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Awaiting 14-day file-change p99 baseline & EDR encryption signal.",
  },
  {
    code: "WEB-01",
    release: "B",
    name: "Public web app exploitation behavior",
    category: "web",
    severity: "high",
    ruleKind: "CORRELATION",
    description: "Correlates suspicious NPM request ID with abnormal app behavior and unexpected child process within 5m.",
    mitreTactic: "Initial Access",
    mitreTechnique: "Exploit Public-Facing Application",
    mitreTechniqueId: "T1190",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["App", "Edge"],
    conditions: "Exclude isolated 404/504 probes and active deploys.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Missing NPM + application request ID correlation pipeline.",
  },
  {
    code: "NET-01",
    release: "B",
    name: "Management port exposed outside change",
    category: "network",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Firewall policy/NAT change granting Guest/WAN access to management services. Verifies effective NAT + ACL.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Edge"],
    conditions: "Verify allowed sources, expiry, and change owner.",
    action: "notify",
    owner: "Network Admin",
    validationStatus: "GAP",
    gapReason: "Missing Sophos firewall config/NAT/ACL audit log source.",
  },
  {
    code: "VM-01",
    release: "B",
    name: "Multiple critical VMs stopped unexpectedly",
    category: "hypervisor",
    severity: "critical",
    ruleKind: "HEALTH",
    description: "Operational P1 rule (no ATT&CK tag). >=2 critical VMs stopped on same host in 5m outside schedule, or sole DC stopped.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Hyper-V"],
    conditions: "Check power, host health, and failover; open security case only with tamper evidence.",
    action: "notify",
    owner: "IT Manager",
    validationStatus: "GAP",
    gapReason: "Missing Hyper-V admin & VM state log source.",
  },
  {
    code: "VUL-01",
    release: "B",
    name: "Urgent KEV vulnerability requiring patching",
    category: "vulnerability",
    severity: "critical",
    ruleKind: "DETECTION",
    description: "Operational patching rule: affected package + CISA KEV listed + reachable exposure + fresh evidence. Never auto-opens intrusion incident.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "Windows", "App"],
    conditions: "Evaluated by PACE V2 riskPolicyEngine + ctiRescanService (6h KEV/EPSS rescan).",
    action: "notify",
    owner: "Service Owner",
    validationStatus: "READY",
    gapReason: null,
  },
  // ---- Release C (5 official CSV rules — pending log onboarding) ----
  {
    code: "M365-01",
    release: "C",
    name: "External email auto-forwarding rule",
    category: "cloud",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Inbox rule forwarding to unapproved external domain via Exchange audit. Never collects email body.",
    mitreTactic: "Collection",
    mitreTechnique: "Email Collection: Email Forwarding Rule",
    mitreTechniqueId: "T1114.003",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["M365"],
    conditions: "Verify mailbox owner, recipient domain, and delegation change.",
    action: "notify",
    owner: "SOC Lead",
    validationStatus: "GAP",
    gapReason: "Missing Microsoft Purview Exchange audit log source.",
  },
  {
    code: "M365-02",
    release: "C",
    name: "Cloud admin role assigned",
    category: "cloud",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Sensitive Entra ID role assignment outside approved change per tenant and object ID.",
    mitreTactic: "Persistence",
    mitreTechnique: "Account Manipulation: Additional Cloud Roles",
    mitreTechniqueId: "T1098.003",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["M365"],
    conditions: "Verify role duration, grantor, and PIM/change approval.",
    action: "notify",
    owner: "IT Manager",
    validationStatus: "GAP",
    gapReason: "Missing Entra ID audit & role assignment log source.",
  },
  {
    code: "NET-02",
    release: "C",
    name: "Guest or IoT traffic allowed to management zone",
    category: "network",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Allowed session from prohibited Guest/IoT VLAN toward management services with confirmed connection.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Edge"],
    conditions: "Separate deny vs allow; cross-check VP181 VLAN map, NAT, and managed devices.",
    action: "notify",
    owner: "Network Admin",
    validationStatus: "GAP",
    gapReason: "Missing VP181 firewall allow/VLAN/DHCP log source.",
  },
  {
    code: "CTR-01",
    release: "C",
    name: "Interactive admin exec inside production container",
    category: "container",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Interactive admin command outside CI/CD pipeline on production container correlated with container ID and actor.",
    mitreTactic: "Execution",
    mitreTechnique: "Container Administration Command",
    mitreTechniqueId: "T1609",
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["Ubuntu", "App"],
    conditions: "Cross-check maintenance window, healthcheck, and deploy schedule.",
    action: "alert",
    owner: "System Admin",
    validationStatus: "GAP",
    gapReason: "Missing Docker audit/runtime exec log source.",
  },
  {
    code: "APP-01",
    release: "C",
    name: "Moodle LMS site admin role granted",
    category: "application",
    severity: "high",
    ruleKind: "DETECTION",
    description: "Site admin or global privilege granted in Moodle outside workflow (distinguished from course teacher role). Never stores exam data.",
    mitreTactic: null,
    mitreTechnique: null,
    mitreTechniqueId: null,
    wazuhRuleIds: [],
    nativeRuleUuids: [],
    targetPlatforms: ["App"],
    conditions: "Cross-check training request and granting administrator.",
    action: "notify",
    owner: "App Owner",
    validationStatus: "GAP",
    gapReason: "Missing Moodle LMS audit/role-change log source.",
  },
];

/** Backward-compatible alias pointing to the full official PACE rule catalog. */
export const RELEASE_A_RULE_CATALOG = PACE_RULE_CATALOG;
