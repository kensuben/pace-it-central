import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  autoMatchFloorNodes,
  listBuildingModels3D,
  MAX_GLB_BYTES,
  openBuildingModelAsset,
  updateModelNodeMappings,
  uploadBuildingModel3D,
} from "@/server/services/buildingModel3dService";
import type { ObjectStorage } from "@/server/storage/objectStorage";

const db = vi.hoisted(() => ({
  building: { findUnique: vi.fn() },
  buildingModel3D: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  modelNodeMapping: { upsert: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

function buildGlbFile(jsonPayload: object): File {
  const jsonText = JSON.stringify(jsonPayload);
  const padded = jsonText.padEnd(Math.ceil(jsonText.length / 4) * 4, " ");
  const jsonBytes = new TextEncoder().encode(padded);
  const total = 20 + jsonBytes.byteLength;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.set(jsonBytes, 20);
  return new File([bytes], "tower.glb", { type: "model/gltf-binary" });
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("buildingModel3dService", () => {
  it("auto-matches GLB floor node names to building floors", () => {
    const floors = [
      { id: "f-b2", code: "B2", name: "Basement 2" },
      { id: "f-1f", code: "1F", name: "First Floor" },
    ];
    expect(autoMatchFloorNodes(["Floor_B2", "1F_Slab", "Roof_Shell"], floors)).toEqual([
      { sceneNodeName: "Floor_B2", semanticType: "FLOOR", floorId: "f-b2" },
      { sceneNodeName: "1F_Slab", semanticType: "FLOOR", floorId: "f-1f" },
      { sceneNodeName: "Roof_Shell", semanticType: "BUILDING", floorId: null },
    ]);
  });

  it("rejects non-GLB binary uploads with HTTP 415", async () => {
    db.building.findUnique.mockResolvedValue({
      id: "b-1",
      floors: [{ id: "f-1", code: "1F", name: "First Floor" }],
    });
    const fakeStorage = { put: vi.fn(), delete: vi.fn() } as unknown as ObjectStorage;
    const badFile = new File([new Uint8Array([1, 2, 3, 4])], "bad.glb");
    await expect(
      uploadBuildingModel3D("b-1", { name: "Bad", file: badFile }, fakeStorage),
    ).rejects.toMatchObject({ status: 415, code: "GLB_INVALID" });
    expect(fakeStorage.put).not.toHaveBeenCalled();
  });

  it("stores valid GLB uploads and persists auto-mapped floor nodes", async () => {
    db.building.findUnique.mockResolvedValue({
      id: "b-1",
      floors: [{ id: "f-b2", code: "B2", name: "Server Room" }],
    });
    db.buildingModel3D.create.mockImplementation(({ data }) => Promise.resolve(data));
    const fakeStorage = {
      put: vi.fn().mockResolvedValue({ key: "ok" }),
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as ObjectStorage;

    const file = buildGlbFile({
      asset: { version: "2.0" },
      nodes: [{ name: "B2_Server_Slab" }, { name: "Outer_Facade" }],
      meshes: [{}],
    });
    const created = await uploadBuildingModel3D("b-1", { name: "Main Tower", file }, fakeStorage);
    expect(fakeStorage.put).toHaveBeenCalledTimes(1);
    expect(created).toMatchObject({
      buildingId: "b-1",
      name: "Main Tower",
      status: "READY",
      sourceFormat: "GLB",
      runtimeFormat: "GLB",
    });
    expect(db.buildingModel3D.create.mock.calls[0][0].data.nodeMappings.create).toEqual([
      { sceneNodeName: "B2_Server_Slab", semanticType: "FLOOR", floorId: "f-b2" },
      { sceneNodeName: "Outer_Facade", semanticType: "BUILDING", floorId: null },
    ]);
  });

  it("lists building models with and without scenarioId filter", async () => {
    db.buildingModel3D.findMany.mockResolvedValue([{ id: "m-1" }]);
    await expect(listBuildingModels3D("b-1")).resolves.toEqual([{ id: "m-1" }]);
    expect(db.buildingModel3D.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { buildingId: "b-1" } }),
    );

    await listBuildingModels3D("b-1", "sc-1");
    expect(db.buildingModel3D.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { buildingId: "b-1", OR: [{ scenarioId: "sc-1" }, { scenarioId: null }] },
      }),
    );
  });

  it("validates upload name, file size, missing building, and cleans up storage on DB error", async () => {
    const fakeStorage = {
      put: vi.fn().mockResolvedValue({ key: "ok" }),
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as ObjectStorage;
    const validFile = buildGlbFile({ asset: { version: "2.0" }, nodes: [], meshes: [] });

    await expect(
      uploadBuildingModel3D("b-1", { name: "   ", file: validFile }, fakeStorage),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_NAME" });

    const emptyFile = new File([], "empty.glb");
    await expect(
      uploadBuildingModel3D("b-1", { name: "Empty", file: emptyFile }, fakeStorage),
    ).rejects.toMatchObject({ status: 413, code: "GLB_SIZE_INVALID" });

    const oversized = { size: MAX_GLB_BYTES + 1 } as File;
    await expect(
      uploadBuildingModel3D("b-1", { name: "Big", file: oversized }, fakeStorage),
    ).rejects.toMatchObject({ status: 413, code: "GLB_SIZE_INVALID" });

    db.building.findUnique.mockResolvedValue(null);
    await expect(
      uploadBuildingModel3D("b-missing", { name: "Tower", file: validFile }, fakeStorage),
    ).rejects.toMatchObject({ status: 404, code: "BUILDING_NOT_FOUND" });

    db.building.findUnique.mockResolvedValue({ id: "b-1", floors: [] });
    db.buildingModel3D.create.mockRejectedValue(new Error("DB down"));
    await expect(
      uploadBuildingModel3D("b-1", { name: "Tower", file: validFile }, fakeStorage),
    ).rejects.toThrow("DB down");
    expect(fakeStorage.delete).toHaveBeenCalledTimes(1);
  });

  it("updates node mappings and validates input and model existence", async () => {
    await expect(updateModelNodeMappings("b-1", "m-1", { mappings: "nope" })).rejects.toMatchObject({
      status: 400,
      code: "INVALID_MAPPINGS",
    });

    db.buildingModel3D.findFirst.mockResolvedValue(null);
    await expect(
      updateModelNodeMappings("b-1", "m-missing", { mappings: [] }),
    ).rejects.toMatchObject({ status: 404, code: "MODEL_NOT_FOUND" });

    db.buildingModel3D.findFirst.mockResolvedValue({ id: "m-1" });
    db.modelNodeMapping.upsert.mockResolvedValue({});
    db.modelNodeMapping.findMany.mockResolvedValue([
      { sceneNodeName: "Floor_1", semanticType: "FLOOR", floorId: "f-1" },
    ]);

    const result = await updateModelNodeMappings("b-1", "m-1", {
      mappings: [{ sceneNodeName: "Floor_1", semanticType: "FLOOR", floorId: "f-1" }],
    });
    expect(db.modelNodeMapping.upsert).toHaveBeenCalledTimes(1);
    expect(result).toHaveLength(1);
  });

  it("opens building model asset stream and falls back to sourceStorageKey", async () => {
    const fakeStream = { fake: true };
    const fakeStorage = {
      openRead: vi.fn().mockResolvedValue(fakeStream),
    } as unknown as ObjectStorage;

    db.buildingModel3D.findFirst.mockResolvedValue(null);
    await expect(openBuildingModelAsset("b-1", "m-missing", fakeStorage)).rejects.toMatchObject({
      status: 404,
      code: "MODEL_NOT_FOUND",
    });

    db.buildingModel3D.findFirst.mockResolvedValue({
      id: "m-1",
      name: "Tower.glb",
      runtimeStorageKey: null,
      sourceStorageKey: "buildings/b-1/models/m-1.glb",
    });
    await expect(openBuildingModelAsset("b-1", "m-1", fakeStorage)).resolves.toEqual({
      name: "Tower.glb",
      stream: fakeStream,
    });
    expect(fakeStorage.openRead).toHaveBeenCalledWith("buildings/b-1/models/m-1.glb");

    db.buildingModel3D.findFirst.mockResolvedValue({
      id: "m-2",
      name: "Tower2.glb",
      runtimeStorageKey: "buildings/b-1/models/m-2-runtime.glb",
      sourceStorageKey: "buildings/b-1/models/m-2.glb",
    });
    await openBuildingModelAsset("b-1", "m-2", fakeStorage);
    expect(fakeStorage.openRead).toHaveBeenLastCalledWith("buildings/b-1/models/m-2-runtime.glb");
  });
});
