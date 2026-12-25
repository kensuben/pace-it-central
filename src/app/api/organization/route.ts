import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import { createOrganizationUnit, listOrganizationUnits, readJsonBody } from "@/server/itam";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    return apiSuccess(await listOrganizationUnits());
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    return apiCreated(await createOrganizationUnit(await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}
