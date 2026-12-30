import { getPrismaClient } from "@/server/db/client";

import { notifyAlert } from "./notifierService";
import { loadIntegration } from "./wazuhClient";

const DAY_MS = 24 * 60 * 60_000;
const THRESHOLD_CACHE_MS = 60_000;

function readPositiveNumber(name: string, fallback: number, max = 100): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

function readStoredPercent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value >= 1 && value <= 100 ? value : null;
}

export interface ThresholdConfig {
  cpuWarn: number;
  cpuCrit: number;
  memWarn: number;
  memCrit: number;
  diskWarn: number;
  diskCrit: number;
}

let cachedThresholds: { value: ThresholdConfig; expiresAt: number } | null = null;

export function resetThresholdConfigCache(): void {
  cachedThresholds = null;
}

export async function getThresholdConfig(): Promise<ThresholdConfig> {
  const now = Date.now();
  if (cachedThresholds && cachedThresholds.expiresAt > now) {
    return cachedThresholds.value;
  }

  let stored: Record<string, unknown> = {};
  try {
    const row = await loadIntegration("thresholds");
    stored = row?.config ?? {};
  } catch {
    // Settings DB unavailable: fall back to environment/defaults.
  }

  const cpuWarn = readStoredPercent(stored.cpuWarning) ?? readPositiveNumber("SOC_CPU_WARN_PCT", 85);
  const cpuCrit = Math.max(cpuWarn, readPositiveNumber("SOC_CPU_CRIT_PCT", 95));
  const memWarn = readStoredPercent(stored.memoryWarning) ?? readPositiveNumber("SOC_MEM_WARN_PCT", 85);
  const memCrit = Math.max(memWarn, readPositiveNumber("SOC_MEM_CRIT_PCT", 95));
  const diskCrit = readStoredPercent(stored.diskCritical) ?? readPositiveNumber("SOC_DISK_CRIT_PCT", 95);
  const diskWarn = Math.min(diskCrit, readPositiveNumber("SOC_DISK_WARN_PCT", Math.max(1, diskCrit - 10)));

  const value: ThresholdConfig = { cpuWarn, cpuCrit, memWarn, memCrit, diskWarn, diskCrit };
  cachedThresholds = { value, expiresAt: now + THRESHOLD_CACHE_MS };
  return value;
}

export interface HostMetricThresholdInput {
  agentId: string;
  agentName?: string | null;
  hostname?: string | null;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
  sampledAt?: Date;
}

export interface TriggeredThreshold {
  metric: "cpu" | "memory" | "storage";
  severity: "warning" | "critical";
  ruleId: string;
  value: number;
}

interface MetricBand {
  metric: "cpu" | "memory" | "storage";
  label: string;
  warnRuleId: string;
  critRuleId: string;
  warnKey: "cpuWarn" | "memWarn" | "diskWarn";
  critKey: "cpuCrit" | "memCrit" | "diskCrit";
}

const METRIC_BANDS: readonly MetricBand[] = [
  { metric: "cpu", label: "CPU", warnRuleId: "100011", critRuleId: "100012", warnKey: "cpuWarn", critKey: "cpuCrit" },
  { metric: "memory", label: "Memory", warnRuleId: "100013", critRuleId: "100014", warnKey: "memWarn", critKey: "memCrit" },
  { metric: "storage", label: "Disk", warnRuleId: "100015", critRuleId: "100016", warnKey: "diskWarn", critKey: "diskCrit" },
];

export async function evaluateMetricSampleThresholds(
  sample: HostMetricThresholdInput,
): Promise<{ triggered: TriggeredThreshold[] }> {
  const triggered: TriggeredThreshold[] = [];
  const target = sample.agentName || sample.hostname || `agent-${sample.agentId}`;
  const timestamp = (sample.sampledAt ?? new Date()).toISOString();
  const thresholds = await getThresholdConfig();

  for (const band of METRIC_BANDS) {
    const value = sample[band.metric];
    if (value === null || !Number.isFinite(value)) continue;
    const warn = thresholds[band.warnKey];
    const crit = thresholds[band.critKey];

    if (value >= crit) {
      triggered.push({ metric: band.metric, severity: "critical", ruleId: band.critRuleId, value });
      try {
        await notifyAlert({
          ruleId: band.critRuleId,
          ruleDescription: `CRITICAL ${band.label} utilization on ${target}: ${value}% (threshold ${crit}%)`,
          level: 14,
          agentName: target,
          timestamp,
        });
      } catch {
        // Notification failures must never break metrics ingestion.
      }
    } else if (value >= warn) {
      triggered.push({ metric: band.metric, severity: "warning", ruleId: band.warnRuleId, value });
      try {
        await notifyAlert({
          ruleId: band.warnRuleId,
          ruleDescription: `HIGH ${band.label} utilization on ${target}: ${value}% (threshold ${warn}%)`,
          level: 10,
          agentName: target,
          timestamp,
        });
      } catch {
        // Notification failures must never break metrics ingestion.
      }
    }
  }

  return { triggered };
}

export async function checkStaleHostMetrics(
  now: Date = new Date(),
): Promise<{ checked: number; alerted: number }> {
  try {
    const offlineMinutes = readPositiveNumber("SOC_HOST_OFFLINE_MIN", 5, 1440);
    const offlineMs = offlineMinutes * 60_000;
    const since = new Date(now.getTime() - 2 * DAY_MS); // Full metrics retention (48h).

    // Aggregated in PostgreSQL: a row limit would hide silent hosts behind the chatty ones.
    const rows = await getPrismaClient().socAgentMetric.groupBy({
      by: ["agentId"],
      where: { sampledAt: { gte: since } },
      _max: { sampledAt: true, agentName: true, hostname: true },
    });

    let alerted = 0;
    for (const { agentId, _max: row } of rows) {
      if (!row.sampledAt) continue;
      const ageMs = now.getTime() - row.sampledAt.getTime();
      if (ageMs < offlineMs) continue;
      const silentMin = Math.round(ageMs / 60_000);
      const target = row.agentName || row.hostname || `agent-${agentId}`;
      alerted += 1;
      try {
        await notifyAlert({
          ruleId: "100017",
          ruleDescription: `Host metrics silent on ${target} for ${silentMin}m (threshold ${offlineMinutes}m)`,
          level: 10,
          agentName: target,
          timestamp: now.toISOString(),
        });
      } catch {
        // Keep checking other hosts even if one notification fails.
      }
    }

    return { checked: rows.length, alerted };
  } catch (error) {
    // Never fail silently: this is the check that notices missing telemetry.
    console.error("Stale host metrics check failed", error);
    return { checked: 0, alerted: 0 };
  }
}
