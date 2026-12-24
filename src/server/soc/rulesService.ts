import type { Prisma, SocRule } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";

/** Exact MITRE ATT&CK enterprise tactic IDs, in kill-chain order. */
export const MITRE_TACTIC_IDS: Readonly<Record<string, string>> = {
  Reconnaissance: "TA0043",
  "Resource Development": "TA0042",
  "Initial Access": "TA0001",
  Execution: "TA0002",
  Persistence: "TA0003",
  "Privilege Escalation": "TA0004",
  "Defense Evasion": "TA0005",
  "Credential Access": "TA0006",
  Discovery: "TA0007",
  "Lateral Movement": "TA0008",
  Collection: "TA0009",
  "Command and Control": "TA0011",
  Exfiltration: "TA0010",
  Impact: "TA0040",
};

export type SocRuleInput = Omit<Prisma.SocRuleCreateInput, "id" | "createdAt" | "updatedAt">;

export function listSocRules(): Promise<SocRule[]> {
  return getPrismaClient().socRule.findMany({ orderBy: { code: "asc" } });
}

export function getSocRule(id: string): Promise<SocRule | null> {
  return getPrismaClient().socRule.findUnique({ where: { id } });
}

export function createSocRule(data: SocRuleInput): Promise<SocRule> {
  return getPrismaClient().socRule.create({ data });
}

export function updateSocRule(id: string, data: Partial<SocRuleInput>): Promise<SocRule> {
  return getPrismaClient().socRule.update({ where: { id }, data });
}

export function deleteSocRule(id: string): Promise<SocRule> {
  return getPrismaClient().socRule.delete({ where: { id } });
}

/** Exclusion rules win over detection rules that share a Wazuh rule ID. */
export function findEnabledSocRuleByWazuhId(ruleId: string): Promise<SocRule | null> {
  return getPrismaClient().socRule.findFirst({
    where: { enabled: true, wazuhRuleIds: { has: ruleId } },
    orderBy: [{ isExclusion: "desc" }, { code: "asc" }],
  });
}
