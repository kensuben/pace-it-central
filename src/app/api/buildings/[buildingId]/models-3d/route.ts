import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import {
  listBuildingModels3D,
  uploadBuildingModel3D,
} from "@/server/services/buildingModel3dService";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ buildingId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    const { buildingId } = await params;
    const scenarioId = new URL(request.url).searchParams.get("scenarioId");
    return apiSuccess(await listBuildingModels3D(buildingId, scenarioId));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const { buildingId } = await params;
    const form = await request.formData();
    const file = form.get("file");
    const name = String(form.get("name") ?? "");
    const scenarioId = form.get("scenarioId") ? String(form.get("scenarioId")) : null;
    if (!(file instanceof File)) {
      throw new AppError("GLB_REQUIRED", "A .glb file is required.", 400);
    }
    const created = await uploadBuildingModel3D(buildingId, { name, scenarioId, file });
    return apiCreated(created);
  } catch (error) {
    return apiError(error);
  }
}
