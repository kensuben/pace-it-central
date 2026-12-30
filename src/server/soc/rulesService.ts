import type { Prisma, SocRule } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";

import {
  evaluateExclusionForAlert,
  PACE_RULE_CATALOG,
  validateExclusionSafety,
  type ExclusionSafetyInput,
} from "./rulePolicy";

/**
 * MITRE ATT&CK Enterprise v20.2 tactics (15 tactics).
 * From v19 onward, Defense Evasion split into Stealth (TA0005) and Defense Impairment (TA0112).
 * Legacy "Defense Evasion" alias is preserved in TACTIC_ALIASES for historical mappings.
 */
export const MITRE_TACTIC_IDS: Readonly<Record<string, string>> = {
  Reconnaissance: "TA0043",
  "Resource Development": "TA0042",
  "Initial Access": "TA0001",
  Execution: "TA0002",
  Persistence: "TA0003",
  "Privilege Escalation": "TA0004",
  Stealth: "TA0005",
  "Defense Impairment": "TA0112",
  "Credential Access": "TA0006",
  Discovery: "TA0007",
  "Lateral Movement": "TA0008",
  Collection: "TA0009",
  "Command and Control": "TA0011",
  Exfiltration: "TA0010",
  Impact: "TA0040",
};

export const MITRE_TACTIC_ALIASES: Readonly<Record<string, string>> = {
  "Defense Evasion": "Stealth",
};

/** Retired by ATT&CK v19 (split into Stealth and Defense Impairment); kept to label older findings. */
export const LEGACY_TACTIC_IDS: Readonly<Record<string, string>> = {
  "Defense Evasion": "TA0005",
};

export function resolveMitreTacticId(name: string | null | undefined): string | null {
  if (!name) return null;
  if (MITRE_TACTIC_IDS[name]) return MITRE_TACTIC_IDS[name];
  const alias = MITRE_TACTIC_ALIASES[name];
  return alias ? (MITRE_TACTIC_IDS[alias] ?? null) : null;
}

export type SocRuleInput = Omit<Prisma.SocRuleCreateInput, "id" | "createdAt" | "updatedAt">;

const LOGIC_FIELDS = [
  "wazuhRuleIds",
  "nativeRuleUuids",
  "conditions",
  "mitreTechniqueId",
  "mitreTactic",
] as const;

export function listSocRules(options: { includeArchived?: boolean } = {}): Promise<SocRule[]> {
  return getPrismaClient().socRule.findMany({
    ...(options.includeArchived ? {} : { where: { archivedAt: null } }),
    orderBy: [{ archivedAt: "asc" }, { code: "asc" }],
  });
}

export function getSocRule(id: string): Promise<SocRule | null> {
  return getPrismaClient().socRule.findUnique({ where: { id } });
}

export function createSocRule(data: SocRuleInput): Promise<SocRule> {
  return getPrismaClient().socRule.create({
    data: {
      ...data,
      ruleKind: data.ruleKind ?? (data.isExclusion ? "EXCLUSION" : "DETECTION"),
      revision: 1,
    },
  });
}

export function hasRuleLogicChanged(
  before: Partial<SocRule>,
  patch: Partial<SocRuleInput>,
): boolean {
  for (const field of LOGIC_FIELDS) {
    if (!(field in patch)) continue;
    const prev = before[field];
    const next = patch[field];
    if (JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null)) {
      return true;
    }
  }
  return false;
}

/**
 * Updates a rule, bumps `revision`, and automatically revokes `VALIDATED` -> `READY`
 * whenever detection/mapping logic changes so historical validation is never falsely claimed.
 */
export async function updateSocRule(
  id: string,
  data: Partial<SocRuleInput>,
  existingBefore?: SocRule | null,
): Promise<SocRule> {
  const prisma = getPrismaClient();
  const before = existingBefore ?? (await prisma.socRule.findUnique({ where: { id } }));
  const logicChanged = before ? hasRuleLogicChanged(before, data) : false;
  const shouldRevokeValidation =
    logicChanged && before?.validationStatus === "VALIDATED" && data.validationStatus === undefined;

  return prisma.socRule.update({
    where: { id },
    data: {
      ...data,
      ...(before ? { revision: before.revision + 1 } : {}),
      ...(shouldRevokeValidation ? { validationStatus: "READY" } : {}),
    },
  });
}

/** Soft-archives a rule that has historical matches; deletes outright only if unused. */
export async function deleteOrArchiveSocRule(id: string): Promise<{ rule: SocRule; archived: boolean }> {
  const prisma = getPrismaClient();
  const existing = await prisma.socRule.findUnique({ where: { id } });
  const hasHistory = Boolean(
    existing &&
      (existing.suppressedCount > 0 ||
        existing.verifiedCount > 0 ||
        existing.falsePositiveCount > 0 ||
        existing.lastMatchedAt !== null),
  );
  if (hasHistory) {
    const rule = await prisma.socRule.update({
      where: { id },
      data: { archivedAt: new Date(), enabled: false },
    });
    return { rule, archived: true };
  }
  const rule = await prisma.socRule.delete({ where: { id } });
  return { rule, archived: false };
}

export function deleteSocRule(id: string): Promise<SocRule> {
  return getPrismaClient().socRule.delete({ where: { id } });
}

export function archiveSocRule(id: string): Promise<SocRule> {
  return getPrismaClient().socRule.update({
    where: { id },
    data: { archivedAt: new Date(), enabled: false },
  });
}

export function restoreSocRule(id: string): Promise<SocRule> {
  return getPrismaClient().socRule.update({
    where: { id },
    data: { archivedAt: null },
  });
}

/** Exclusion rules win over detection rules that share a Wazuh rule ID or UUID. */
export function findEnabledSocRuleByWazuhId(ruleId: string): Promise<SocRule | null> {
  return getPrismaClient().socRule.findFirst({
    where: {
      enabled: true,
      archivedAt: null,
      OR: [{ wazuhRuleIds: { has: ruleId } }, { nativeRuleUuids: { has: ruleId } }],
    },
    orderBy: [{ isExclusion: "desc" }, { code: "asc" }],
  });
}

/** Simulates how many historical alerts (last 14d) an exclusion rule would suppress vs bypass for P1. */
export async function simulateExclusionImpact(
  input: ExclusionSafetyInput & { code?: string; days?: number },
) {
  const safety = validateExclusionSafety({ ...input, isExclusion: true, ruleKind: "EXCLUSION" });
  const days = Math.max(1, Math.min(30, input.days ?? 14));
  const since = new Date(Date.now() - days * 86_400_000);
  const prisma = getPrismaClient();

  const recentAlerts = await prisma.socAlertEvent.findMany({
    where: { occurredAt: { gte: since } },
    select: {
      id: true,
      ruleId: true,
      ruleLevel: true,
      srcIp: true,
      agentId: true,
      agentName: true,
      ruleDescription: true,
      occurredAt: true,
    },
    orderBy: { occurredAt: "desc" },
    take: 2000,
  });

  const candidateRule = {
    id: "sim",
    code: input.code ?? "SIM-EX",
    enabled: true,
    isExclusion: true,
    ruleKind: "EXCLUSION",
    wazuhRuleIds: input.wazuhRuleIds,
    nativeRuleUuids: input.nativeRuleUuids ?? [],
    conditions: input.conditions,
    expiresAt: input.expiresAt ?? null,
    archivedAt: null,
  };

  let wouldSuppress = 0;
  let bypassedP1 = 0;
  const sampleMatched: Array<{
    id: string;
    ruleId: string | null;
    ruleLevel: number;
    agentName: string | null;
    ruleDescription: string;
    action: "EXCLUDED" | "BYPASSED_P1";
  }> = [];

  for (const alert of recentAlerts) {
    const res = evaluateExclusionForAlert(alert, [candidateRule]);
    if (res.action === "NONE") continue;
    if (res.action === "EXCLUDED") wouldSuppress += 1;
    if (res.action === "BYPASSED_P1") bypassedP1 += 1;
    if (sampleMatched.length < 10) {
      sampleMatched.push({
        id: alert.id,
        ruleId: alert.ruleId,
        ruleLevel: alert.ruleLevel,
        agentName: alert.agentName,
        ruleDescription: alert.ruleDescription,
        action: res.action,
      });
    }
  }

  return {
    days,
    scannedAlerts: recentAlerts.length,
    wouldSuppress,
    bypassedP1,
    safety,
    sampleMatched,
  };
}

/** Idempotently upserts the full 30-rule PACE catalog (+ OBS-03) and archives deprecated draft LOG-01. */
export async function syncReleaseACatalog(): Promise<{ created: number; updated: number; total: number }> {
  const prisma = getPrismaClient();
  let created = 0;
  let updated = 0;

  for (const seed of PACE_RULE_CATALOG) {
    const existing = await prisma.socRule.findUnique({ where: { code: seed.code } });
    if (!existing) {
      await prisma.socRule.create({
        data: {
          code: seed.code,
          name: seed.name,
          category: seed.category,
          severity: seed.severity,
          ruleKind: seed.ruleKind,
          description: seed.description,
          mitreTactic: seed.mitreTactic,
          mitreTechnique: seed.mitreTechnique,
          mitreTechniqueId: seed.mitreTechniqueId,
          wazuhRuleIds: seed.wazuhRuleIds,
          nativeRuleUuids: seed.nativeRuleUuids,
          targetPlatforms: seed.targetPlatforms,
          conditions: seed.conditions,
          action: seed.action,
          owner: seed.owner,
          validationStatus: seed.validationStatus,
          gapReason: seed.gapReason,
          isExclusion: false,
          enabled: seed.validationStatus !== "GAP",
          revision: 1,
        },
      });
      created += 1;
    } else {
      await prisma.socRule.update({
        where: { id: existing.id },
        data: {
          name: seed.name,
          category: seed.category,
          severity: seed.severity,
          ruleKind: seed.ruleKind,
          description: seed.description,
          mitreTactic: seed.mitreTactic,
          mitreTechnique: seed.mitreTechnique,
          mitreTechniqueId: seed.mitreTechniqueId,
          targetPlatforms: existing.targetPlatforms.length > 0 ? existing.targetPlatforms : seed.targetPlatforms,
          owner: existing.owner || seed.owner,
          gapReason: existing.validationStatus === "VALIDATED" ? null : seed.gapReason,
        },
      });
      updated += 1;
    }
  }

  // Soft-archive deprecated draft code LOG-01 (superseded by WIN-01 / T1685.005).
  const legacyLog01 = await prisma.socRule.findUnique({ where: { code: "LOG-01" } });
  if (legacyLog01 && !legacyLog01.archivedAt) {
    await prisma.socRule.update({
      where: { id: legacyLog01.id },
      data: {
        archivedAt: new Date(),
        enabled: false,
        gapReason: "Replaced by WIN-01 (T1685.005) per PACE 30-rule catalog.",
      },
    });
  }

  return { created, updated, total: PACE_RULE_CATALOG.length };
}
