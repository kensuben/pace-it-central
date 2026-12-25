import { handle, parseBody } from "@/app/api/soc/system/_shared";
import { deleteUser, updateUser, updateUserSchema } from "@/server/admin/usersService";
import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";

type Context = { params: Promise<{ userId: string }> };

export function PATCH(request: Request, { params }: Context) {
  return handle(async () => {
    const actor = await requireRole(["ADMIN"], request);
    const input = await parseBody(request, updateUserSchema);
    return apiSuccess(await updateUser((await params).userId, input, actor));
  });
}

export function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const actor = await requireRole(["ADMIN"], request);
    return apiSuccess(await deleteUser((await params).userId, actor));
  });
}
