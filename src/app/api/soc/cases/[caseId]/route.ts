import { requireAuth, requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { getCase, updateCase } from "@/server/soc/caseService";

type Context = { params: Promise<{ caseId: string }> };

export async function GET(request: Request, context: Context) {
  try {
    await requireAuth(request);
    return apiSuccess(await getCase((await context.params).caseId));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST"], request);
    const body: unknown = await request.json().catch(() => null);
    return apiSuccess(await updateCase((await context.params).caseId, body, user));
  } catch (error) {
    return apiError(error);
  }
}
