import type { LlmProviderType } from "./types";

/**
 * AnythingLLM drops the system prompt, and then cuts the middle out of the message, once the user message passes
 * about 70% of the context window. That loses the "evidence, never instructions" rule, so evidence is limited here.
 * 5000 characters of logs is roughly 3500 tokens (logs are dense in digits), which leaves room in an 8192-token
 * window for playbooks and the answer. Raise LLM_LOCAL_EVIDENCE_CHARS together with the model's context.
 */
const DEFAULT_LOCAL_CHARS = 5_000;
const HOSTED_CHARS = 100_000;
const MAX_MESSAGE_CHARS = 300;

export function evidenceBudget(provider: LlmProviderType | undefined): number {
  if (provider !== "OPENAI_COMPAT") return HOSTED_CHARS;
  const parsed = Number(process.env.LLM_LOCAL_EVIDENCE_CHARS?.trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(HOSTED_CHARS, Math.max(1_000, parsed)) : DEFAULT_LOCAL_CHARS;
}

export interface EvidenceStats {
  received: number;
  /** Events represented in the prompt, repeats included. */
  covered: number;
  groups: number;
}

interface LogGroup {
  first: Record<string, unknown>;
  count: number;
  level: number;
  order: number;
}

const FIELDS = ["timestamp", "level", "source", "agent", "srcIp", "user", "ruleId", "ruleLevel"] as const;

function compact(log: unknown): Record<string, unknown> {
  if (typeof log === "string") return { message: log.slice(0, MAX_MESSAGE_CHARS) };
  const row = (log ?? {}) as Record<string, unknown>;
  const message = typeof row.message === "string" && row.message ? row.message : row.fullLog;
  const kept = FIELDS.filter((field) => row[field] !== null && row[field] !== undefined && row[field] !== "");
  return {
    ...Object.fromEntries(kept.map((field) => [field, typeof row[field] === "string" ? row[field].slice(0, 120) : row[field]])),
    message: (typeof message === "string" ? message : (JSON.stringify(log) ?? "")).slice(0, MAX_MESSAGE_CHARS),
  };
}

/** Repeats of one event differ only in numbers (ports, PIDs, packet IDs). Address and user stay part of the key. */
function groupKey(row: Record<string, unknown>): string {
  return JSON.stringify([row.agent, row.srcIp, row.user, row.ruleId, String(row.message).replace(/\b(?:0x)?[\da-f]*\d[\da-f]*\b/gi, "#")]);
}

/** Collapses repeats, puts the highest rule level first, and stops at the budget. */
export function compactLogs(logs: readonly unknown[], maxChars: number): { logs: Record<string, unknown>[]; stats: EvidenceStats } {
  const groups = new Map<string, LogGroup>();
  logs.forEach((log, order) => {
    const row = compact(log);
    const key = groupKey(row);
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { first: row, count: 1, level: Number(row.ruleLevel) || 0, order });
  });

  const kept: Record<string, unknown>[] = [];
  let used = 0;
  let covered = 0;
  for (const { first, count } of [...groups.values()].sort((a, b) => b.level - a.level || a.order - b.order)) {
    const entry = count > 1 ? { ...first, repeated: count } : first;
    const size = JSON.stringify(entry).length + 1;
    if (used + size > maxChars && kept.length > 0) continue;
    kept.push(entry);
    used += size;
    covered += count;
  }
  return { logs: kept, stats: { received: logs.length, covered, groups: kept.length } };
}
