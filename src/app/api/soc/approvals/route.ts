import { requireAuth } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { listPendingApprovals } from "@/server/soc/caseService";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const items = await listPendingApprovals();
    return apiSuccess({ items, total: items.length });
  } catch (error) {
    return apiError(error);
  }
}
