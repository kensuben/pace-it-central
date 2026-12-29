import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { bulkUpdateCases } from "@/server/soc/caseService";

export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST"], request);
    const result = await bulkUpdateCases(await request.json().catch(() => null), user);
    return apiSuccess(result);
  } catch (error) {
    return apiError(error);
  }
}
