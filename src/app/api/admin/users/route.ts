import { handle, parseBody } from "@/app/api/soc/system/_shared";
import { createUser, createUserSchema, listUsers } from "@/server/admin/usersService";
import { requireRole } from "@/server/auth";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";

export function GET(request: Request) {
  return handle(async () => {
    await requireRole(["ADMIN"], request);
    return apiSuccess(await listUsers());
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const actor = await requireRole(["ADMIN"], request);
    return apiCreated(await createUser(await parseBody(request, createUserSchema), actor));
  });
}
