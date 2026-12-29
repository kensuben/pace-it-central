import { randomUUID } from "node:crypto";

import { z } from "zod";

import { parseGlbHeader } from "@/domain/spatial/scene3d";
import type { ModelNodeSemanticType } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { getObjectStorage } from "@/server/storage";
import type { ObjectStorage } from "@/server/storage/objectStorage";

export const MAX_GLB_BYTES = 50 * 1024 * 1024;

export interface FloorSummaryLike {
  id: string;
  code: string;
  name: string;
}

export interface AutoNodeMapping {
  sceneNodeName: string;
  semanticType: ModelNodeSemanticType;
  floorId: string | null;
}

export const updateNodeMappingsSchema = z.object({
  mappings: z
    .array(
      z.object({
        sceneNodeName: z.string().trim().min(1).max(200),
        semanticType: z.enum(["BUILDING", "FLOOR", "WALL", "ROOM", "ROOF", "STAIR", "OTHER"]),
        floorId: z.string().trim().min(1).nullable(),
      }),
    )
    .max(500),
});

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Matches GLB scene node names (e.g. "Floor_B2", "1F_Slab") to building floor codes/names. */
export function autoMatchFloorNodes(
  nodeNames: string[],
  floors: FloorSummaryLike[],
): AutoNodeMapping[] {
  const uniqueNames = [...new Set(nodeNames.map((n) => n.trim()).filter(Boolean))];
  return uniqueNames.map((sceneNodeName) => {
    const normalizedNode = normalizeToken(sceneNodeName);
    const matched = floors.find((floor) => {
      const code = normalizeToken(floor.code);
      const name = normalizeToken(floor.name);
      return (
        (code.length >= 2 && normalizedNode.includes(code)) ||
        (name.length >= 3 && normalizedNode.includes(name))
      );
    });
    return {
      sceneNodeName,
      semanticType: matched ? "FLOOR" : "BUILDING",
      floorId: matched ? matched.id : null,
    };
  });
}

async function* singleChunk(bytes: Uint8Array) {
  yield bytes;
}

export async function listBuildingModels3D(buildingId: string, scenarioId?: string | null) {
  const prisma = getPrismaClient();
  return prisma.buildingModel3D.findMany({
    where: {
      buildingId,
      ...(scenarioId ? { OR: [{ scenarioId }, { scenarioId: null }] } : {}),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      buildingId: true,
      scenarioId: true,
      name: true,
      sourceFormat: true,
      runtimeFormat: true,
      status: true,
      metadataJson: true,
      createdAt: true,
      nodeMappings: {
        orderBy: { sceneNodeName: "asc" },
        select: {
          id: true,
          sceneNodeName: true,
          semanticType: true,
          floorId: true,
          zoneId: true,
        },
      },
    },
  });
}

export async function uploadBuildingModel3D(
  buildingId: string,
  input: { name: string; scenarioId?: string | null; file: File },
  storage: ObjectStorage = getObjectStorage(),
) {
  const name = input.name.trim();
  if (!name || name.length > 120) {
    throw new AppError("INVALID_NAME", "Model name must be 1–120 characters.", 400);
  }
  if (!input.file || input.file.size === 0 || input.file.size > MAX_GLB_BYTES) {
    throw new AppError("GLB_SIZE_INVALID", `GLB file must be between 1 byte and ${MAX_GLB_BYTES} bytes.`, 413);
  }

  const prisma = getPrismaClient();
  const building = await prisma.building.findUnique({
    where: { id: buildingId },
    select: {
      id: true,
      floors: { orderBy: { level: "asc" }, select: { id: true, code: true, name: true } },
    },
  });
  if (!building) {
    throw new AppError("BUILDING_NOT_FOUND", "Building not found.", 404);
  }

  const bytes = new Uint8Array(await input.file.arrayBuffer());
  const header = parseGlbHeader(bytes);
  if (!header.valid) {
    throw new AppError("GLB_INVALID", header.error ?? "File is not a valid glTF 2.0 binary (.glb).", 415);
  }

  const modelId = randomUUID();
  const storageKey = `buildings/${buildingId}/models/${modelId}.glb`;
  await storage.put({
    key: storageKey,
    contentType: "model/gltf-binary",
    body: singleChunk(bytes),
    maxBytes: MAX_GLB_BYTES,
  });

  const autoMappings = autoMatchFloorNodes(header.nodeNames, building.floors);

  try {
    return await prisma.buildingModel3D.create({
      data: {
        id: modelId,
        buildingId,
        scenarioId: input.scenarioId || null,
        name,
        sourceFormat: "GLB",
        runtimeFormat: "GLB",
        sourceStorageKey: storageKey,
        runtimeStorageKey: storageKey,
        status: "READY",
        metadataJson: {
          version: header.version ?? 2,
          byteLength: bytes.byteLength,
          meshCount: header.meshCount,
          nodeCount: header.nodeNames.length,
        },
        nodeMappings: {
          create: autoMappings.map((item) => ({
            sceneNodeName: item.sceneNodeName,
            semanticType: item.semanticType,
            floorId: item.floorId,
          })),
        },
      },
      include: { nodeMappings: { orderBy: { sceneNodeName: "asc" } } },
    });
  } catch (error) {
    await storage.delete(storageKey).catch(() => undefined);
    throw error;
  }
}

export async function updateModelNodeMappings(
  buildingId: string,
  modelId: string,
  input: unknown,
) {
  const parsed = updateNodeMappingsSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("INVALID_MAPPINGS", parsed.error.issues[0]?.message ?? "Invalid node mappings.", 400);
  }

  const prisma = getPrismaClient();
  const model = await prisma.buildingModel3D.findFirst({
    where: { id: modelId, buildingId },
    select: { id: true },
  });
  if (!model) {
    throw new AppError("MODEL_NOT_FOUND", "3D model not found.", 404);
  }

  await prisma.$transaction(async (tx) => {
    for (const entry of parsed.data.mappings) {
      await tx.modelNodeMapping.upsert({
        where: {
          buildingModel3DId_sceneNodeName: {
            buildingModel3DId: modelId,
            sceneNodeName: entry.sceneNodeName,
          },
        },
        create: {
          buildingModel3DId: modelId,
          sceneNodeName: entry.sceneNodeName,
          semanticType: entry.semanticType,
          floorId: entry.floorId,
        },
        update: {
          semanticType: entry.semanticType,
          floorId: entry.floorId,
        },
      });
    }
  });

  return prisma.modelNodeMapping.findMany({
    where: { buildingModel3DId: modelId },
    orderBy: { sceneNodeName: "asc" },
  });
}

export async function openBuildingModelAsset(
  buildingId: string,
  modelId: string,
  storage: ObjectStorage = getObjectStorage(),
) {
  const model = await getPrismaClient().buildingModel3D.findFirst({
    where: { id: modelId, buildingId },
    select: { id: true, name: true, runtimeStorageKey: true, sourceStorageKey: true },
  });
  if (!model) throw new AppError("MODEL_NOT_FOUND", "3D model not found.", 404);
  const key = model.runtimeStorageKey ?? model.sourceStorageKey;
  const stream = await storage.openRead(key);
  return { name: model.name, stream };
}
