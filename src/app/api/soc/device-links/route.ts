import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import {
  autoReconcileDevices,
  getSecuritySummaryForDevice,
  linkDeviceManually,
  linkDeviceSchema,
  listDeviceLinksSnapshot,
} from "@/server/soc/deviceReconciliationService";

const querySchema = z.object({ deviceInstanceId: z.string().min(1).max(64).optional() });

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("auto-reconcile") }),
  linkDeviceSchema.extend({ action: z.literal("link") }),
]);

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) throw new AppError("INVALID_REQUEST", "Invalid deviceInstanceId.", 400);
    const { deviceInstanceId } = query.data;
    return apiSuccess(
      deviceInstanceId ? await getSecuritySummaryForDevice(deviceInstanceId) : await listDeviceLinksSnapshot(),
    );
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      throw new AppError("INVALID_REQUEST", body.error.issues[0]?.message ?? "Invalid request body.", 400);
    }
    return apiSuccess(
      body.data.action === "auto-reconcile"
        ? await autoReconcileDevices(user)
        : await linkDeviceManually(body.data.deviceInstanceId, body.data.wazuhAgentId, user),
    );
  } catch (error) {
    return apiError(error);
  }
}
