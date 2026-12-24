import { z } from "zod";

import { requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { unlinkDevice } from "@/server/soc/deviceReconciliationService";

const linkIdSchema = z.string().min(1).max(64);

export async function DELETE(request: Request, { params }: { params: Promise<{ linkId: string }> }) {
  try {
    const user = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const linkId = linkIdSchema.safeParse((await params).linkId);
    if (!linkId.success) throw new AppError("INVALID_REQUEST", "Invalid link ID.", 400);
    return apiSuccess(await unlinkDevice(linkId.data, user));
  } catch (error) {
    return apiError(error);
  }
}
