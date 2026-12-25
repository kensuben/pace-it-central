import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import { createCase, listCases } from "@/server/soc/caseService";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const params = [...new URL(request.url).searchParams].filter(([, value]) => value !== "");
    const { items, ...meta } = await listCases(Object.fromEntries(params));
    return apiSuccess(items, meta);
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST"], request);
    return apiCreated(await createCase(await request.json().catch(() => null), user));
  } catch (error) {
    return apiError(error);
  }
}
