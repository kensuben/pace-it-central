import { requireAuth, requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { deleteTicket, getTicket, readJsonBody, updateTicket } from "@/server/itam";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    return apiSuccess(await getTicket((await params).id));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER", "SOC_ANALYST"], request);
    return apiSuccess(await updateTicket((await params).id, await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    return apiSuccess(await deleteTicket((await params).id, actor));
  } catch (error) {
    return apiError(error);
  }
}
