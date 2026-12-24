import { handle, parseQuery } from "@/app/api/soc/system/_shared";
import { auditQuerySchema, listAuditLogs } from "@/server/admin/auditService";
import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";

export function GET(request: Request) {
  return handle(async () => {
    await requireRole(["ADMIN"], request);
    const { items, ...meta } = await listAuditLogs(parseQuery(request, auditQuerySchema));
    return apiSuccess(items, meta);
  });
}
