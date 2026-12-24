import { requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiCreated, apiError } from "@/server/http/apiResponse";
import { createRackPlacement } from "@/server/services/spatialPlanningService";

export async function POST(request: Request) {
  try {
    await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const body = await request.json().catch(() => {
      throw new AppError(
        "INVALID_JSON",
        "Request body must be valid JSON.",
        400,
      );
    });
    return apiCreated(await createRackPlacement(body));
  } catch (error) {
    return apiError(error);
  }
}
