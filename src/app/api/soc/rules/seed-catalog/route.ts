import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { syncReleaseACatalog } from "@/server/soc/rulesService";

import { audit, handle } from "../../system/_shared";

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const result = await syncReleaseACatalog();
    await audit(user, "soc.rules.sync_release_a", "SocRule", "release-a", { after: result });
    return apiSuccess(result);
  });
}
