import { z } from "zod";

import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { testConnector } from "@/server/itam/connectors";
import { connectorSchema } from "@/server/itam/connectors/config";
import { parseInput, readJsonBody } from "@/server/itam/organizationService";

const testSchema = z.strictObject({
  connector: connectorSchema,
  config: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(request: Request) {
  try {
    await requireRole(["ADMIN"], request);
    const { connector, config } = parseInput(testSchema, await readJsonBody(request));
    return apiSuccess(await testConnector(connector, config));
  } catch (error) {
    return apiError(error);
  }
}
