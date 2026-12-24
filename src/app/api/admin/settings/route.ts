import { handle, parseBody } from "@/app/api/soc/system/_shared";
import { getSettings, updateSettings } from "@/server/admin/settingsService";
import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { z } from "zod";

export function GET(request: Request) {
  return handle(async () => {
    await requireRole(["ADMIN"], request);
    return apiSuccess(await getSettings());
  });
}

export function PUT(request: Request) {
  return handle(async () => {
    const actor = await requireRole(["ADMIN"], request);
    // The service validates once; parsing here as well would apply defaults twice.
    return apiSuccess(await updateSettings(await parseBody(request, z.unknown()), actor));
  });
}
