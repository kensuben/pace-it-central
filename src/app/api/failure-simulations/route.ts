import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { simulateFailure } from "@/server/services/scenarioService";

export async function POST(request: Request) {
  try { await requireRole(["ADMIN", "IT_ENGINEER"], request); return apiSuccess(await simulateFailure(await request.json())); }
  catch (error) { return apiError(error); }
}
