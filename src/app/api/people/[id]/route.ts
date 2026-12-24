import { requireAuth, requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { deletePerson, getPerson, queryParams, readJsonBody, updatePerson } from "@/server/itam";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    return apiSuccess(await getPerson((await params).id));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    return apiSuccess(await updatePerson((await params).id, await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const detach = queryParams(request).detach === "true";
    return apiSuccess(await deletePerson((await params).id, actor, { detach }));
  } catch (error) {
    return apiError(error);
  }
}
