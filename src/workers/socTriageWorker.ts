import { setTimeout as delay } from "node:timers/promises";

import { getPrismaClient } from "@/server/db/client";
import { getAlertSourceAdapter } from "@/server/soc/alertSources";
import { ingestAlerts, releaseStaleClaims, triageAlert } from "@/server/soc/vigilEngine";

const once = process.argv.includes("--once");
const INTERVAL_MS = Math.max(1000, Number(process.env.SOC_TRIAGE_INTERVAL_MS) || 15_000);
const INITIAL_LOOKBACK_MS = 60 * 60 * 1000;
const BATCH_SIZE = 10;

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
  for (const { id } of queue) {
    try {
      if (await triageAlert(id)) triaged += 1;
    } catch (error) {
      failed += 1;
      console.error(`SOC triage of alert ${id} failed`, error);
    }
  }
  if (inserted || triaged || failed || released) {
    console.log(`SOC triage: ingested=${inserted} triaged=${triaged} failed=${failed} released=${released}`);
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
