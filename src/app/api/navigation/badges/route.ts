import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const prisma = getPrismaClient();
    const [pendingApprovals, openCases, openTickets] = await Promise.all([
      prisma.socApprovalAction.count({ where: { status: "PENDING" } }),
      prisma.socCase.count({
        where: { status: { in: ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL"] } },
      }),
      prisma.itTicket.count({
        where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } },
      }),
    ]);
    return apiSuccess({ pendingApprovals, openCases, openTickets });
  } catch (error) {
    return apiError(error);
  }
}
