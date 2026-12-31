import { z } from "zod";

import { textLines, toList, toText } from "./lenient";

export const LLM_PROVIDERS = ["ANTHROPIC", "GEMINI", "OPENAI_COMPAT"] as const;
export type LlmProviderType = (typeof LLM_PROVIDERS)[number];

export interface LlmConfig {
  /** AnythingLLM workspace slug holding the remediation playbooks. Unset turns the feature off. */
  knowledgeModel?: string;
  provider: LlmProviderType;
  model: string;
  apiKey?: string;
  baseUrl?: string;
}

export const ACTION_TYPES = [
  "BLOCK_IP",
  "ISOLATE_HOST",
  "DISABLE_ACCOUNT",
  "RESTART_AGENT",
  "INVESTIGATE_HOST",
  "CLOSE_CASE",
  "CREATE_TICKET",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const triageDecisionSchema = z.object({
  verdict: z.enum(["noise", "benign", "auto_resolved", "suspicious", "malicious"]),
  confidence: z.number().min(0).max(100).transform(Math.round),
  riskScore: z.number().min(0).max(100).transform(Math.round),
  summary: z.string().min(1).max(4000),
  recommendedActions: z.array(z.string().max(500)).max(10).default([]),
  proposedAction: z
    .object({ actionType: z.enum(ACTION_TYPES), reason: z.string().min(1).max(1000) })
    .nullish(),
  claims: z
    .array(
      z.object({
        text: z.string().min(1).max(500),
        status: z.enum(["VERIFIED", "UNKNOWN", "INFERRED"]),
        evidenceIds: z.array(z.string().min(1).max(128)).max(10).default([]),
      }),
    )
    .max(12)
    .optional(),
  missingEvidence: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        question: z.string().min(1).max(400),
        ownerRole: z.string().min(1).max(64),
      }),
    )
    .max(10)
    .optional(),
  readOnlyChecks: z.array(z.string().max(300)).max(8).optional(),
  recommendedPriority: z.enum(["P1", "P2", "P3", "P4"]).optional(),
});
export type TriageDecision = z.infer<typeof triageDecisionSchema>;

export interface TriageInput {
  alert: {
    ruleId: string | null;
    ruleLevel: number;
    ruleDescription: string;
    ruleGroups: string[];
    mitreIds: string[];
    agentId: string | null;
    agentName: string | null;
    agentIp: string | null;
    srcIp: string | null;
    dstIp: string | null;
    filePath: string | null;
    severity: string;
    fullLog: string | null;
    occurredAt: string;
  };
  /** Digital Twin / ITAM facts about the affected host; null when it is not linked. */
  context: Record<string, unknown> | null;
}

const textList = textLines(20);

export const analysisSchema = z.object({
  summary: z.unknown().optional().transform((value) => toText(value).slice(0, 4000)).pipe(z.string().min(1)),
  riskLevel: z.preprocess((value) => toText(value).toUpperCase(), z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"])),
  riskScore: z
    .preprocess((value) => (typeof value === "string" ? Number.parseFloat(value) : value), z.number().min(0).max(100))
    .transform(Math.round),
  threats: z.unknown().optional().transform((value) =>
    toList(value)
      .map((item) => {
        const threat = (item && typeof item === "object" ? item : { name: item }) as Record<string, unknown>;
        const mitreId = /\bT\d{4}(?:\.\d{3})?\b/.exec(toText(threat.mitreId))?.[0] ?? null;
        return { name: toText(threat.name).slice(0, 300), mitreId, description: toText(threat.description).slice(0, 1000) };
      })
      .filter((threat) => threat.name || threat.description)
      .slice(0, 20),
  ),
  insights: textList,
  recommendations: textList,
});
export type AiAnalysis = z.infer<typeof analysisSchema>;
