export interface AiAuditRow {
  entityType: string;
  timestamp: Date;
  afterJson: unknown;
}

export interface AiGroupStats {
  count: number;
  failed: number;
  failureRate: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

export interface AiStatsResult {
  analysis: AiGroupStats;
  remediation: AiGroupStats;
}

interface ParsedSample {
  ok: boolean;
  durationMs: number;
}

/** Excludes legacy or malformed rows missing boolean `ok` or finite non-negative `durationMs`. */
function parseSample(afterJson: unknown): ParsedSample | null {
  if (!afterJson || typeof afterJson !== "object" || Array.isArray(afterJson)) {
    return null;
  }
  const record = afterJson as Record<string, unknown>;
  if (typeof record.ok !== "boolean") return null;
  if (
    typeof record.durationMs !== "number" ||
    !Number.isFinite(record.durationMs) ||
    record.durationMs < 0
  ) {
    return null;
  }
  return { ok: record.ok, durationMs: record.durationMs };
}

function nearestRankPercentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index] ?? null;
}

function computeGroupStats(samples: ParsedSample[]): AiGroupStats {
  const count = samples.length;
  if (count === 0) {
    return {
      count: 0,
      failed: 0,
      failureRate: null,
      p50Ms: null,
      p95Ms: null,
      maxMs: null,
    };
  }
  let failed = 0;
  const successDurations: number[] = [];
  for (const sample of samples) {
    if (sample.ok) {
      successDurations.push(sample.durationMs);
    } else {
      failed += 1;
    }
  }
  successDurations.sort((a, b) => a - b);
  return {
    count,
    failed,
    failureRate: failed / count,
    p50Ms: nearestRankPercentile(successDurations, 50),
    p95Ms: nearestRankPercentile(successDurations, 95),
    maxMs:
      successDurations.length > 0
        ? (successDurations[successDurations.length - 1] ?? null)
        : null,
  };
}

export function aggregateAiStats(rows: readonly AiAuditRow[]): AiStatsResult {
  const analysis: ParsedSample[] = [];
  const remediation: ParsedSample[] = [];
  for (const row of rows) {
    const sample = parseSample(row.afterJson);
    if (!sample) continue;
    if (row.entityType === "AiAnalysis") analysis.push(sample);
    else if (row.entityType === "AiRemediation") remediation.push(sample);
  }
  return {
    analysis: computeGroupStats(analysis),
    remediation: computeGroupStats(remediation),
  };
}
