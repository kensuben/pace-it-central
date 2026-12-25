import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { decideApproval } from "@/server/soc/caseService";

export async function POST(request: Request, context: { params: Promise<{ approvalId: string }> }) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST"], request);
    const body: unknown = await request.json().catch(() => null);
    return apiSuccess(await decideApproval((await context.params).approvalId, body, user));
  } catch (error) {
    return apiError(error);
  }
}
