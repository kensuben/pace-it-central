import { requireAuth } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { getMitreData } from "@/server/soc/mitreService";

import { handle } from "../../system/_shared";

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return apiSuccess(await getMitreData());
  });
}
