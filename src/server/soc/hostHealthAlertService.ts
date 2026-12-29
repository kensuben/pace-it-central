import { getPrismaClient } from "@/server/db/client";

import { notifyAlert } from "./notifierService";

const DAY_MS = 24 * 60 * 60_000;

function readPositiveNumber(name: string, fallback: number, max = 100): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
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
  warnEnv: string;
  critEnv: string;
}

const METRIC_BANDS: readonly MetricBand[] = [
  { metric: "cpu", label: "CPU", warnRuleId: "100011", critRuleId: "100012", warnEnv: "SOC_CPU_WARN_PCT", critEnv: "SOC_CPU_CRIT_PCT" },
  { metric: "memory", label: "Memory", warnRuleId: "100013", critRuleId: "100014", warnEnv: "SOC_MEM_WARN_PCT", critEnv: "SOC_MEM_CRIT_PCT" },
  { metric: "storage", label: "Disk", warnRuleId: "100015", critRuleId: "100016", warnEnv: "SOC_DISK_WARN_PCT", critEnv: "SOC_DISK_CRIT_PCT" },
];

export async function evaluateMetricSampleThresholds(
  sample: HostMetricThresholdInput,
): Promise<{ triggered: TriggeredThreshold[] }> {
  const triggered: TriggeredThreshold[] = [];
  const target = sample.agentName || sample.hostname || `agent-${sample.agentId}`;
  const timestamp = (sample.sampledAt ?? new Date()).toISOString();

  for (const band of METRIC_BANDS) {
    const value = sample[band.metric];
    if (value === null || !Number.isFinite(value)) continue;
    const warn = readPositiveNumber(band.warnEnv, 85);
    const crit = Math.max(warn, readPositiveNumber(band.critEnv, 95));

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
    const since = new Date(now.getTime() - DAY_MS);

    const rows = await getPrismaClient().socAgentMetric.findMany({
      where: { sampledAt: { gte: since } },
      orderBy: { sampledAt: "desc" },
      take: 500,
    });

    const latestByAgent = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latestByAgent.has(row.agentId)) latestByAgent.set(row.agentId, row);
    }

    let alerted = 0;
    for (const row of latestByAgent.values()) {
      const ageMs = now.getTime() - row.sampledAt.getTime();
      if (ageMs < offlineMs) continue;
      const silentMin = Math.round(ageMs / 60_000);
      const target = row.agentName || row.hostname || `agent-${row.agentId}`;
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

    return { checked: latestByAgent.size, alerted };
  } catch {
    return { checked: 0, alerted: 0 };
  }
}
