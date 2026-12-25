import { setTimeout as delay } from "node:timers/promises";

import { getPrismaClient } from "@/server/db/client";
import { loadConnectorConfig } from "@/server/itam/connectors/config";
import { runItamSync } from "@/server/itam/connectors/syncService";

const once = process.argv.includes("--once");
const TICK_MS = 60_000;

/** Runs each enabled connector whose `syncIntervalMinutes` has elapsed since its last run. */
async function tick() {
  for (const connector of ["GLPI", "JIRA"] as const) {
    try {
      const config = await loadConnectorConfig(connector);
      if (!config.isEnabled) continue;
      const last = await getPrismaClient().itamSyncRun.findFirst({
        where: { connector },
        orderBy: { startedAt: "desc" },
        select: { startedAt: true },
      });
      if (last && Date.now() - last.startedAt.getTime() < config.syncIntervalMinutes * 60_000) continue;
      const result = await runItamSync({ connector, direction: config.syncDirection });
      console.log(
        `ITAM sync ${connector} ${result.status}: pulled=${result.pulledCount} pushed=${result.pushedCount} errors=${result.errorCount}`,
      );
    } catch (error) {
      console.error(`ITAM sync ${connector} failed`, error);
      if (once) process.exitCode = 1;
    }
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
    await tick();
    await delay(TICK_MS);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
