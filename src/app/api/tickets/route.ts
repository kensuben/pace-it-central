import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import { createTicket, listTickets, queryParams, readJsonBody } from "@/server/itam";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const { items, ...meta } = await listTickets(queryParams(request));
    return apiSuccess(items, meta);
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER", "SOC_ANALYST"], request);
    return apiCreated(await createTicket(await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}
