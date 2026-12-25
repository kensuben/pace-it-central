import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { runItamSync } from "@/server/itam/connectors/syncService";
import { readJsonBody, runMutation, writeAudit } from "@/server/itam/organizationService";

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN"], request);
    const result = await runItamSync(await readJsonBody(request), { actor });
    // Real runs are audited by the service together with their run record.
    if (result.dryRun) {
      await runMutation((tx) =>
        writeAudit(tx, actor, "ITAM_SYNC_DRY_RUN", "IntegrationConfig", result.connector.toLowerCase(), undefined, result),
      );
    }
    return apiSuccess(result);
  } catch (error) {
    return apiError(error);
  }
}
