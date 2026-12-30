import { setTimeout as delay } from "node:timers/promises";

import { getPrismaClient } from "@/server/db/client";
import { getAlertSourceAdapter } from "@/server/soc/alertSources";
import { rescanOpenVulnerabilityCases } from "@/server/soc/ctiRescanService";
import { checkStaleHostMetrics } from "@/server/soc/hostHealthAlertService";
import {
  checkConnectedSilentSources,
  runCor01Correlation,
  runIam02Correlation,
  runThresholdMonitors,
} from "@/server/soc/thresholdMonitorService";
import { ingestAlerts, pruneOldNoiseAlerts, releaseStaleClaims, triageAlert } from "@/server/soc/vigilEngine";
import { mapWithConcurrency } from "@/server/soc/wazuhClient";

function parseClampedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

const once = process.argv.includes("--once");
const INTERVAL_MS = Math.max(1000, Number(process.env.SOC_TRIAGE_INTERVAL_MS) || 15_000);
const INITIAL_LOOKBACK_MS = 60 * 60 * 1000;
const BATCH_SIZE = parseClampedInt(process.env.SOC_TRIAGE_BATCH_SIZE, 25, 1, 100);
const CONCURRENCY = parseClampedInt(process.env.SOC_TRIAGE_CONCURRENCY, 4, 1, 10);
const RETENTION_DAYS = parseClampedInt(process.env.SOC_ALERT_RETENTION_DAYS, 30, 0, 3650);
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const HEALTH_CHECK_INTERVAL_MS = 60_000;
const THRESHOLD_INTERVAL_MS = 60_000;
const OBS02_INTERVAL_MS = 15 * 60_000;
const CTI_RESCAN_INTERVAL_MS = 6 * 60 * 60 * 1000;

let lastPrunedAt = 0;
let lastThresholdAt = 0;
let lastObs02At = 0;
let lastCtiRescanAt = 0;
let lastHealthCheckAt = 0;

async function pollSources() {
  const prisma = getPrismaClient();
  let inserted = 0;
  for (const source of await prisma.alertSource.findMany({ where: { isEnabled: true } })) {
    const adapter = getAlertSourceAdapter(source.type);
    if (!adapter) continue;
    try {
      const since = source.lastPolledAt ?? new Date(Date.now() - INITIAL_LOOKBACK_MS);
      const result = await adapter.fetchRecentAlerts(since);
      if (!result.available) {
        console.warn(`SOC source ${source.key} unavailable: ${result.message}`);
        continue;
      }
      inserted += (await ingestAlerts(result.alerts, source.id)).inserted;
      await prisma.alertSource.update({ where: { id: source.id }, data: { lastPolledAt: result.resumeFrom } });
      if (source.type === "WAZUH" && Date.now() - lastThresholdAt >= THRESHOLD_INTERVAL_MS) {
        lastThresholdAt = Date.now();
        try {
          const [thresholdAlerts, iam02Alerts, cor01Alerts] = await Promise.all([
            runThresholdMonitors(),
            runIam02Correlation(),
            runCor01Correlation(),
          ]);
          const combined = [...thresholdAlerts, ...iam02Alerts, ...cor01Alerts];
          if (combined.length > 0) {
            inserted += (await ingestAlerts(combined, source.id)).inserted;
          }
        } catch (thresholdError) {
          console.error(`SOC threshold/correlation monitor for ${source.key} failed`, thresholdError);
        }
      }
    } catch (error) {
      console.error(`SOC source ${source.key} failed`, error);
    }
  }
  return inserted;
}

async function tick() {
  const inserted = await pollSources();
  const released = await releaseStaleClaims();
  const queue = await getPrismaClient().socAlertEvent.findMany({
    where: { outcome: "WAITING_TRIAGE" },
    orderBy: [{ ruleLevel: "desc" }, { occurredAt: "asc" }],
    take: BATCH_SIZE,
    select: { id: true },
  });
  let triaged = 0;
  let failed = 0;
  await mapWithConcurrency(queue, CONCURRENCY, async ({ id }) => {
    try {
      if (await triageAlert(id)) triaged += 1;
    } catch (error) {
      failed += 1;
      console.error(`SOC triage of alert ${id} failed`, error);
    }
  });
  let pruned = 0;
  if (RETENTION_DAYS > 0 && Date.now() - lastPrunedAt >= PRUNE_INTERVAL_MS) {
    lastPrunedAt = Date.now();
    try {
      pruned = await pruneOldNoiseAlerts(RETENTION_DAYS);
    } catch (error) {
      console.error("SOC noise alert retention prune failed", error);
    }
  }
  if (Date.now() - lastHealthCheckAt >= HEALTH_CHECK_INTERVAL_MS) {
    lastHealthCheckAt = Date.now();
    try {
      await checkStaleHostMetrics();
    } catch (error) {
      console.error("SOC host health check failed", error);
    }
  }
  if (Date.now() - lastObs02At >= OBS02_INTERVAL_MS) {
    lastObs02At = Date.now();
    try {
      await checkConnectedSilentSources();
    } catch (error) {
      console.error("SOC OBS-02 silent source check failed", error);
    }
  }
  if (Date.now() - lastCtiRescanAt >= CTI_RESCAN_INTERVAL_MS) {
    try {
      const rescan = await rescanOpenVulnerabilityCases();
      // Feed down: try again in 15 minutes rather than in 6 hours.
      lastCtiRescanAt = rescan.feedAvailable ? Date.now() : Date.now() - CTI_RESCAN_INTERVAL_MS + 15 * 60_000;
      if (rescan.escalated) console.log(`SOC CTI rescan: cases=${rescan.cases} escalated=${rescan.escalated}`);
    } catch (error) {
      lastCtiRescanAt = Date.now() - CTI_RESCAN_INTERVAL_MS + 15 * 60_000;
      console.error("SOC CTI rescan failed", error);
    }
  }
  if (inserted || triaged || failed || released || pruned) {
    console.log(
      `SOC triage: ingested=${inserted} triaged=${triaged} failed=${failed} released=${released} pruned=${pruned}`,
    );
  }
}

async function main() {
  if (once) {
    try {
      await tick();
    } finally {
      await getPrismaClient().$disconnect();
    }
    return;
  }
  for (;;) {
    try {
      await tick();
    } catch (error) {
      console.error("SOC triage tick failed", error);
    }
    await delay(INTERVAL_MS);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
