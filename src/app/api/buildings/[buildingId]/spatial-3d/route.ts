import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ buildingId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    const { buildingId } = await params;
    const scenarioId =
      new URL(request.url).searchParams.get("scenarioId")?.trim() || "scenario-proposed";
    const prisma = getPrismaClient();

    const building = await prisma.building.findUnique({
      where: { id: buildingId },
      select: {
        id: true,
        code: true,
        name: true,
        floors: {
          orderBy: { level: "asc" },
          select: {
            id: true,
            code: true,
            name: true,
            level: true,
            elevationMeters: true,
            spatialZones: {
              where: { floorMap: { scenarioId } },
              select: {
                id: true,
                areaM2: true,
                geometryJson: true,
                zone: { select: { id: true, code: true, name: true } },
              },
            },
            rackPlacements: {
              where: { scenarioId },
              select: {
                id: true,
                rackId: true,
                xMeters: true,
                yMeters: true,
                zMeters: true,
                widthMeters: true,
                depthMeters: true,
                heightMeters: true,
                rotationDegrees: true,
                rack: { select: { code: true, name: true, rackUnits: true } },
                zone: { select: { code: true } },
              },
            },
            devicePlacements: {
              where: { scenarioId },
              select: {
                id: true,
                deviceInstanceId: true,
                xMeters: true,
                yMeters: true,
                zMeters: true,
                device: {
                  select: {
                    hostname: true,
                    model: { select: { category: true, modelName: true } },
                  },
                },
              },
            },
          },
        },
        risers: {
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            xMeters: true,
            yMeters: true,
          },
        },
        buildingModels3D: {
          where: { OR: [{ scenarioId }, { scenarioId: null }] },
          select: {
            id: true,
            name: true,
            status: true,
            runtimeFormat: true,
            nodeMappings: {
              select: {
                sceneNodeName: true,
                semanticType: true,
                floorId: true,
                zoneId: true,
              },
            },
          },
        },
      },
    });

    if (!building) {
      throw new AppError("BUILDING_NOT_FOUND", "Building not found.", 404);
    }

    const cableRoutes = await prisma.cableRoute.findMany({
      where: {
        scenarioId,
        points: { some: { floor: { buildingId } } },
      },
      select: {
        id: true,
        routeType: true,
        calculatedLengthMeters: true,
        points: {
          orderBy: { sequence: "asc" },
          select: {
            floorId: true,
            xMeters: true,
            yMeters: true,
            zMeters: true,
            riserId: true,
          },
        },
      },
    });

    return apiSuccess({
      building,
      scenarioId,
      cableRoutes,
    });
  } catch (error) {
    return apiError(error);
  }
}
