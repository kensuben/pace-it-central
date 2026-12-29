import { describe, expect, it } from "vitest";

import {
  computeFloorElevation,
  DEFAULT_CAMERA_3D,
  parseGlbHeader,
  projectPoint3D,
  resolveFloorVisibility,
  resolveVisibleGlbNodes,
} from "@/domain/spatial/scene3d";

function buildValidGlb(jsonPayload: object): Uint8Array {
  const jsonText = JSON.stringify(jsonPayload);
  const paddedLength = Math.ceil(jsonText.length / 4) * 4;
  const paddedJson = jsonText.padEnd(paddedLength, " ");
  const jsonBytes = new TextEncoder().encode(paddedJson);
  const totalLength = 20 + jsonBytes.byteLength;
  const buffer = new Uint8Array(totalLength);
  const view = new DataView(buffer.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonBytes.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  buffer.set(jsonBytes, 20);
  return buffer;
}

describe("scene3d helpers", () => {
  it("projects 3D points finitely and places higher elevation above lower elevation", () => {
    const center = { x: 10, y: 10, z: 3 };
    const viewport = { width: 800, height: 500 };
    const low = projectPoint3D({ x: 10, y: 10, z: 0 }, center, DEFAULT_CAMERA_3D, viewport);
    const high = projectPoint3D({ x: 10, y: 10, z: 6 }, center, DEFAULT_CAMERA_3D, viewport);

    expect(Number.isFinite(low.sx) && Number.isFinite(low.sy)).toBe(true);
    expect(Number.isFinite(high.sx) && Number.isFinite(high.sy)).toBe(true);
    expect(high.sy).toBeLessThan(low.sy);
  });

  it("computes floor elevations with explode spacing", () => {
    expect(computeFloorElevation({ elevationMeters: 0, level: 0 }, 0, 2)).toBe(0);
    expect(computeFloorElevation({ elevationMeters: 3.5, level: 1 }, 1, 2)).toBe(5.5);
    expect(computeFloorElevation({ elevationMeters: null, level: 2 }, 2, 1)).toBe(9.2);
  });

  it("resolves floor isolation modes and hidden floors", () => {
    expect(resolveFloorVisibility("f1", "f1", "ISOLATED")).toEqual({
      visible: true,
      opacity: 1,
      interactive: true,
    });
    expect(resolveFloorVisibility("f2", "f1", "ISOLATED")).toEqual({
      visible: false,
      opacity: 0,
      interactive: false,
    });
    expect(resolveFloorVisibility("f2", "f1", "XRAY")).toEqual({
      visible: true,
      opacity: 0.22,
      interactive: false,
    });
    expect(resolveFloorVisibility("f2", "f1", "STACKED")).toEqual({
      visible: true,
      opacity: 1,
      interactive: true,
    });
    expect(resolveFloorVisibility("f1", "f1", "STACKED", new Set(["f1"]))).toEqual({
      visible: false,
      opacity: 0,
      interactive: false,
    });
  });

  it("partitions GLB node mappings by active floor isolation mode", () => {
    const mappings = [
      { sceneNodeName: "Floor_B2", floorId: "b2" },
      { sceneNodeName: "Floor_1F", floorId: "1f" },
      { sceneNodeName: "Outer_Shell", floorId: null },
    ];
    expect(resolveVisibleGlbNodes(mappings, "b2", "ISOLATED")).toEqual({
      visibleNodes: ["Floor_B2"],
      dimmedNodes: ["Outer_Shell"],
      hiddenNodes: ["Floor_1F"],
    });
    expect(resolveVisibleGlbNodes(mappings, "b2", "XRAY")).toEqual({
      visibleNodes: ["Floor_B2", "Outer_Shell"],
      dimmedNodes: ["Floor_1F"],
      hiddenNodes: [],
    });
  });

  it("parses valid glTF 2.0 binary headers and rejects corrupted buffers", () => {
    const glb = buildValidGlb({
      asset: { version: "2.0" },
      nodes: [{ name: "Floor_B2" }, { name: "Rack_A1" }, { name: "" }],
      meshes: [{}, {}],
    });
    expect(parseGlbHeader(glb)).toEqual({
      valid: true,
      version: 2,
      byteLength: glb.byteLength,
      nodeNames: ["Floor_B2", "Rack_A1"],
      meshCount: 2,
    });

    expect(parseGlbHeader(new Uint8Array(4))).toMatchObject({ valid: false });
    const badMagic = glb.slice();
    badMagic[0] = 0;
    expect(parseGlbHeader(badMagic)).toMatchObject({
      valid: false,
      error: "Invalid GLB magic signature.",
    });
  });
});
