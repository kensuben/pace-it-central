import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) {
      return apiSuccess({ cases: [], assets: [], devices: [], tickets: [] });
    }
    const capped = q.slice(0, 100);
    const numMatch = /^#?(\d{1,9})$/.exec(capped)?.[1];
    const prisma = getPrismaClient();

    const [cases, assets, devices, tickets] = await Promise.all([
      prisma.socCase.findMany({
        where: {
          OR: [
            { title: { contains: capped, mode: "insensitive" } },
            ...(numMatch ? [{ caseNumber: Number(numMatch) }] : []),
          ],
        },
        select: { id: true, caseNumber: true, title: true, severity: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
      prisma.assetProfile.findMany({
        where: {
          OR: [
            { name: { contains: capped, mode: "insensitive" } },
            { assetTag: { contains: capped, mode: "insensitive" } },
            { serialNumber: { contains: capped, mode: "insensitive" } },
          ],
        },
        select: { id: true, assetTag: true, name: true, status: true },
        orderBy: { updatedAt: "desc" },
        take: 5,
      }),
      prisma.deviceInstance.findMany({
        where: {
          OR: [
            { hostname: { contains: capped, mode: "insensitive" } },
            { displayName: { contains: capped, mode: "insensitive" } },
            { managementIp: { contains: capped, mode: "insensitive" } },
          ],
        },
        select: { id: true, hostname: true, displayName: true, managementIp: true },
        orderBy: { updatedAt: "desc" },
        take: 5,
      }),
      prisma.itTicket.findMany({
        where: {
          OR: [
            { title: { contains: capped, mode: "insensitive" } },
            ...(numMatch ? [{ ticketNumber: Number(numMatch) }] : []),
          ],
        },
        select: { id: true, ticketNumber: true, title: true, status: true, priority: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
    ]);

    return apiSuccess({ cases, assets, devices, tickets });
  } catch (error) {
    return apiError(error);
  }
}
