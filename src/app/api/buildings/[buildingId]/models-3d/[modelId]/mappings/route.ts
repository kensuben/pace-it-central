import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { updateModelNodeMappings } from "@/server/services/buildingModel3dService";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ buildingId: string; modelId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  try {
    await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const { buildingId, modelId } = await params;
    const body: unknown = await request.json().catch(() => null);
    return apiSuccess(await updateModelNodeMappings(buildingId, modelId, body));
  } catch (error) {
    return apiError(error);
  }
}
