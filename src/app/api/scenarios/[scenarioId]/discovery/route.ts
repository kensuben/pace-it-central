import {
  reconcileDiscoveryRun,
  type DiscoveryBatchPayloadLike,
  type DiscoverySnapshotLike,
} from "@/domain/discovery/reconciliation";
import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ scenarioId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    const { scenarioId } = await params;
    const prisma = getPrismaClient();

    const recentRuns = await prisma.discoveryRun.findMany({
      where: { scenarioId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        status: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        errorCode: true,
        resultJson: true,
        scope: {
          select: {
            id: true,
            name: true,
            mode: true,
            networkDomain: true,
            cidrs: true,
            collectorId: true,
          },
        },
        snapshot: {
          select: {
            deviceCount: true,
            linkCount: true,
            contentHash: true,
          },
        },
      },
    });

    const latestCompletedMeta = recentRuns.find(
      (run) => run.status === "SUCCEEDED" || run.status === "PARTIAL",
    );

    let reconciliation = null;
    if (latestCompletedMeta) {
      const fullRun = await prisma.discoveryRun.findUnique({
        where: { id: latestCompletedMeta.id },
        select: {
          snapshot: { select: { contentJson: true } },
          batches: { select: { payload: true }, orderBy: { batchId: "asc" } },
        },
      });
      if (fullRun?.snapshot?.contentJson) {
        const snapshot = fullRun.snapshot.contentJson as unknown as DiscoverySnapshotLike;
        const batches = fullRun.batches.map(
          (batch) => batch.payload as unknown as DiscoveryBatchPayloadLike,
        );
        reconciliation = reconcileDiscoveryRun(snapshot, batches);
      }
    }

    return apiSuccess({
      scenarioId,
      latestRun: latestCompletedMeta ?? recentRuns[0] ?? null,
      reconciliation,
      recentRuns,
    });
  } catch (error) {
    return apiError(error);
  }
}
