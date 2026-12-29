import type { WazuhEnrollmentToken } from "./wazuhClient";

export type EnrollmentTokenStatus = "active" | "used" | "expired";

export type EnrichedEnrollmentToken<T extends WazuhEnrollmentToken = WazuhEnrollmentToken> = T & {
  agentName: string | null;
  note: string | null;
  status: EnrollmentTokenStatus;
};

export interface ProcessEnrollmentTokensOptions {
  now?: Date;
  maxBusinessDays?: number;
  auditAgentNames?: ReadonlyMap<string, string>;
}

/**
 * Counts full Mon-Fri weekdays elapsed between `from` and `to` in UTC,
 * excluding Saturdays and Sundays. Returns 0 when `to <= from`.
 */
export function countBusinessDaysElapsed(from: Date, to: Date): number {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
    return 0;
  }
  let count = 0;
  const cur = new Date(from.getTime());
  cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= to) {
    const day = cur.getUTCDay();
    if (day !== 0 && day !== 6) {
      count += 1;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

/**
 * Returns true iff `expires` parses to a valid past timestamp and at least
 * `maxBusinessDays` Mon-Fri weekdays have elapsed since expiration.
 */
export function isExpiredBeyondBusinessDays(
  expires: string | undefined,
  now: Date = new Date(),
  maxBusinessDays = 3,
): boolean {
  if (!expires) return false;
  const expiresDate = new Date(expires);
  if (Number.isNaN(expiresDate.getTime()) || now <= expiresDate) {
    return false;
  }
  return countBusinessDaysElapsed(expiresDate, now) >= maxBusinessDays;
}

/**
 * Encodes an optional agent name into Wazuh's `description` field as
 * `agent:<agentName>` or `agent:<agentName> | <note>`, capped at 200 chars.
 */
export function formatTokenDescription(agentName?: string, note?: string): string | undefined {
  const cleanAgent = agentName?.trim() ?? "";
  const cleanNote = note?.trim() ?? "";
  if (!cleanAgent && !cleanNote) return undefined;
  if (cleanAgent && cleanNote) {
    return `agent:${cleanAgent} | ${cleanNote}`.slice(0, 200);
  }
  if (cleanAgent) {
    return `agent:${cleanAgent}`.slice(0, 200);
  }
  return cleanNote.slice(0, 200);
}

/**
 * Parses `agent:<name>` (with optional `| <note>`) from a Wazuh token description.
 */
export function parseTokenMetadata(description?: string): {
  agentName: string | null;
  note: string | null;
} {
  const trimmed = description?.trim() ?? "";
  if (!trimmed) return { agentName: null, note: null };

  const match = /^agent:([^\s|]+)(?:\s*\|\s*(.*))?$/.exec(trimmed);
  if (match) {
    const agentName = match[1]?.trim() || null;
    const note = match[2]?.trim() || null;
    return { agentName, note };
  }

  return { agentName: null, note: trimmed };
}

function parseTimestampMs(value?: string): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Sorts tokens newest first by `created_at` (falling back to `expires`),
 * preserving original order on ties.
 */
export function sortTokensNewestFirst<T extends { created_at?: string; expires?: string }>(
  tokens: T[],
): T[] {
  return tokens
    .map((item, index) => ({
      item,
      index,
      key: parseTimestampMs(item.created_at) ?? parseTimestampMs(item.expires) ?? -Infinity,
    }))
    .sort((a, b) => {
      if (a.key === b.key) return a.index - b.index;
      return b.key - a.key;
    })
    .map((entry) => entry.item);
}

/**
 * Partitions tokens into visible (sorted newest first & enriched with agentName/note/status)
 * and staleExpired (expired >= maxBusinessDays Mon-Fri weekdays ago).
 */
export function processEnrollmentTokens<T extends WazuhEnrollmentToken>(
  tokens: T[],
  options?: ProcessEnrollmentTokensOptions,
): { visible: EnrichedEnrollmentToken<T>[]; staleExpired: T[] } {
  const now = options?.now ?? new Date();
  const maxBusinessDays = options?.maxBusinessDays ?? 3;
  const auditAgentNames = options?.auditAgentNames;

  const visible: EnrichedEnrollmentToken<T>[] = [];
  const staleExpired: T[] = [];

  for (const tk of tokens) {
    if (isExpiredBeyondBusinessDays(tk.expires, now, maxBusinessDays)) {
      staleExpired.push(tk);
      continue;
    }

    const { agentName: parsedAgentName, note } = parseTokenMetadata(tk.description);
    const agentName = parsedAgentName ?? auditAgentNames?.get(tk.id) ?? null;

    const expiresMs = parseTimestampMs(tk.expires);
    let status: EnrollmentTokenStatus;
    if (expiresMs !== null && expiresMs < now.getTime()) {
      status = "expired";
    } else if (tk.max_uses && tk.max_uses > 0 && (tk.uses ?? 0) >= tk.max_uses) {
      status = "used";
    } else {
      status = "active";
    }

    visible.push({
      ...tk,
      agentName,
      note,
      status,
    });
  }

  return {
    visible: sortTokensNewestFirst(visible),
    staleExpired,
  };
}
