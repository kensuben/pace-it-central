import { getLlmConfig } from "@/server/ai/llmProvider";
import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { computeSocOperationalKpis } from "@/server/soc/caseService";
import { checkIndexerHealth } from "@/server/soc/indexerClient";
import { wazuhFetch } from "@/server/soc/wazuhClient";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const prisma = getPrismaClient();

    const [managerRes, indexer, sources, waitingQueue, latestMetric, llmConfig, kpis] =
      await Promise.all([
        wazuhFetch<{ data?: { affected_items?: Array<{ version?: string }> } }>("/manager/info")
          .then((r) => ({
            available: true,
            version: r.data?.affected_items?.[0]?.version ?? "connected",
          }))
          .catch((error: unknown) => ({
            available: false,
            message: error instanceof Error ? error.message : "Wazuh Manager unreachable",
          })),
        checkIndexerHealth(),
        prisma.alertSource.findMany({
          where: { isEnabled: true },
          select: { key: true, lastPolledAt: true },
        }),
        prisma.socAlertEvent.count({ where: { outcome: "WAITING_TRIAGE" } }),
        prisma.socAgentMetric.findFirst({
          orderBy: { sampledAt: "desc" },
          select: { sampledAt: true },
        }),
        getLlmConfig().catch(() => null),
        computeSocOperationalKpis(),
      ]);

    const latestPoll = sources
      .map((s) => s.lastPolledAt)
      .filter((d): d is Date => Boolean(d))
      .sort((a, b) => b.getTime() - a.getTime())[0];

    return apiSuccess({
      checkedAt: new Date().toISOString(),
      wazuhManager: managerRes,
      wazuhIndexer: indexer,
      triageWorker: {
        waitingQueue,
        lastPolledAt: latestPoll ? latestPoll.toISOString() : null,
      },
      metricsIngest: {
        lastSampleAt: latestMetric?.sampledAt ? latestMetric.sampledAt.toISOString() : null,
      },
      llm: llmConfig
        ? { configured: true, provider: llmConfig.provider, model: llmConfig.model }
        : { configured: false, provider: null, model: null },
      kpis,
    });
  } catch (error) {
    return apiError(error);
  }
}
