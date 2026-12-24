import { z } from "zod";

import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { notifyAlert } from "@/server/soc/notifierService";

import { audit, handle, parseBody } from "../system/_shared";

// Unknown keys (e.g. a client-supplied webhookUrl) are stripped by zod.
const schema = z.object({
  alert: z.object({
    ruleId: z.string().min(1).max(64),
    ruleDescription: z.string().min(1).max(1000),
    level: z.number().int().min(0).max(16),
    agentName: z.string().max(128).optional(),
    agentIp: z.string().max(64).optional(),
    srcIp: z.string().max(64).optional(),
    timestamp: z.string().max(64).optional(),
  }),
});

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { alert } = await parseBody(request, schema);
    const outcome = await notifyAlert(alert);
    await audit(user, "soc.notification.send", "SocNotification", alert.ruleId, { after: outcome });
    return apiSuccess(outcome);
  });
}
