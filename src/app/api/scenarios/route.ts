import { requireAuth } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { listScenarios } from "@/server/services/scenarioService";

export async function GET(request: Request) {
  try { await requireAuth(request); return apiSuccess(await listScenarios()); }
  catch (error) { return apiError(error); }
}
