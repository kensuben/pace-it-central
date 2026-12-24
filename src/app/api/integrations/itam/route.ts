import { z } from "zod";

import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { connectorSchema, getPublicConnectorConfigs, saveConnectorConfig } from "@/server/itam/connectors/config";
import { listSyncRuns } from "@/server/itam/connectors/syncService";
import { parseInput, readJsonBody } from "@/server/itam/organizationService";

const updateSchema = z.strictObject({ connector: connectorSchema, config: z.record(z.string(), z.unknown()) });

export async function GET(request: Request) {
  try {
    await requireRole(["ADMIN"], request);
    const [configs, runs] = await Promise.all([getPublicConnectorConfigs(), listSyncRuns()]);
    return apiSuccess({ ...configs, runs });
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireRole(["ADMIN"], request);
    const { connector, config } = parseInput(updateSchema, await readJsonBody(request));
    return apiSuccess(await saveConnectorConfig(connector, config, actor));
  } catch (error) {
    return apiError(error);
  }
}
