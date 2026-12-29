export type SpatialEntityKind = "device" | "rack" | "zone";

export interface SpatialEntityRef {
  kind: SpatialEntityKind;
  id: string;
  floorId: string;
}

export type FloorIsolationMode = "ISOLATED" | "XRAY" | "STACKED";

export interface Camera3D {
  yawDeg: number;
  pitchDeg: number;
  zoom: number;
  panX: number;
  panY: number;
  floorExplodeMeters: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface ProjectedPoint {
  sx: number;
  sy: number;
  depth: number;
}

export interface FloorVisibility {
  visible: boolean;
  opacity: number;
  interactive: boolean;
}

export interface GlbHeaderSummary {
  valid: boolean;
  version?: number;
  byteLength?: number;
  nodeNames: string[];
  meshCount: number;
  error?: string;
}

const DEFAULT_FLOOR_HEIGHT_METERS = 3.6;

export const DEFAULT_CAMERA_3D: Camera3D = {
  yawDeg: -38,
  pitchDeg: 32,
  zoom: 1,
  panX: 0,
  panY: 0,
  floorExplodeMeters: 2.5,
};

export function computeFloorElevation(
  floor: { elevationMeters: number | null; level?: number },
  index: number,
  explodeMeters: number,
): number {
  const base =
    typeof floor.elevationMeters === "number" && Number.isFinite(floor.elevationMeters)
      ? floor.elevationMeters
      : (floor.level ?? index) * DEFAULT_FLOOR_HEIGHT_METERS;
  return base + index * explodeMeters;
}

export function resolveFloorVisibility(
  floorId: string,
  activeFloorId: string,
  mode: FloorIsolationMode,
  hiddenFloorIds: ReadonlySet<string> = new Set(),
): FloorVisibility {
  if (hiddenFloorIds.has(floorId)) {
    return { visible: false, opacity: 0, interactive: false };
  }
  if (mode === "ISOLATED") {
    const isActive = floorId === activeFloorId;
    return {
      visible: isActive,
      opacity: isActive ? 1 : 0,
      interactive: isActive,
    };
  }
  if (mode === "XRAY") {
    const isActive = floorId === activeFloorId;
    return {
      visible: true,
      opacity: isActive ? 1 : 0.22,
      interactive: isActive,
    };
  }
  return { visible: true, opacity: 1, interactive: true };
}

export function resolveVisibleGlbNodes(
  mappings: Array<{ sceneNodeName: string; floorId: string | null }>,
  activeFloorId: string,
  mode: FloorIsolationMode,
  hiddenFloorIds: ReadonlySet<string> = new Set(),
): { visibleNodes: string[]; dimmedNodes: string[]; hiddenNodes: string[] } {
  const visibleNodes: string[] = [];
  const dimmedNodes: string[] = [];
  const hiddenNodes: string[] = [];

  for (const mapping of mappings) {
    if (!mapping.floorId) {
      if (mode === "ISOLATED") dimmedNodes.push(mapping.sceneNodeName);
      else visibleNodes.push(mapping.sceneNodeName);
      continue;
    }
    const vis = resolveFloorVisibility(mapping.floorId, activeFloorId, mode, hiddenFloorIds);
    if (!vis.visible) hiddenNodes.push(mapping.sceneNodeName);
    else if (vis.opacity < 0.99) dimmedNodes.push(mapping.sceneNodeName);
    else visibleNodes.push(mapping.sceneNodeName);
  }

  return { visibleNodes, dimmedNodes, hiddenNodes };
}

export function projectPoint3D(
  point: Point3D,
  center: Point3D,
  camera: Camera3D,
  viewport: { width: number; height: number },
): ProjectedPoint {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const dz = point.z - center.z;

  const yaw = (camera.yawDeg * Math.PI) / 180;
  const pitch = (camera.pitchDeg * Math.PI) / 180;

  // Rotate around vertical Z axis (floor plan X/Y plane).
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rx = dx * cosY - dy * sinY;
  const ry = dx * sinY + dy * cosY;

  // Tilt by pitch around horizontal screen X axis.
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const screenYWorld = ry * sinP - dz * cosP;
  const depth = ry * cosP + dz * sinP;

  const baseScale = Math.min(viewport.width, viewport.height) / 36;
  const perspective = 120 / Math.max(25, 120 + depth * 0.45);
  const scale = baseScale * Math.max(0.25, camera.zoom) * perspective;

  return {
    sx: viewport.width / 2 + camera.panX + rx * scale,
    sy: viewport.height / 2 + camera.panY + screenYWorld * scale,
    depth,
  };
}

/**
 * Safe zero-dependency glTF 2.0 binary (.glb) header & JSON chunk parser.
 * Extracts scene node names and mesh counts for floor node mapping preview.
 */
export function parseGlbHeader(buffer: Uint8Array): GlbHeaderSummary {
  const GLB_MAGIC = 0x46546c67; // "glTF"
  const JSON_CHUNK_TYPE = 0x4e4f534a; // "JSON"

  if (buffer.byteLength < 20) {
    return { valid: false, nodeNames: [], meshCount: 0, error: "File is shorter than GLB header." };
  }

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    return { valid: false, nodeNames: [], meshCount: 0, error: "Invalid GLB magic signature." };
  }

  const version = view.getUint32(4, true);
  const byteLength = view.getUint32(8, true);
  if (version !== 2) {
    return {
      valid: false,
      version,
      byteLength,
      nodeNames: [],
      meshCount: 0,
      error: `Unsupported glTF version ${version}.`,
    };
  }
  if (byteLength > buffer.byteLength || byteLength < 20) {
    return {
      valid: false,
      version,
      byteLength,
      nodeNames: [],
      meshCount: 0,
      error: "GLB length header exceeds buffer size.",
    };
  }

  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== JSON_CHUNK_TYPE || 20 + chunkLength > buffer.byteLength) {
    return {
      valid: false,
      version,
      byteLength,
      nodeNames: [],
      meshCount: 0,
      error: "Missing or truncated glTF JSON chunk.",
    };
  }

  try {
    const jsonBytes = buffer.subarray(20, 20 + chunkLength);
    const jsonText = new TextDecoder("utf-8").decode(jsonBytes).replace(/\0+$/g, "").trim();
    const gltf = JSON.parse(jsonText) as {
      nodes?: Array<{ name?: unknown }>;
      meshes?: unknown[];
    };
    const nodeNames = (gltf.nodes ?? [])
      .map((node) => (typeof node?.name === "string" ? node.name.trim() : ""))
      .filter(Boolean);
    return {
      valid: true,
      version,
      byteLength,
      nodeNames,
      meshCount: Array.isArray(gltf.meshes) ? gltf.meshes.length : 0,
    };
  } catch {
    return {
      valid: false,
      version,
      byteLength,
      nodeNames: [],
      meshCount: 0,
      error: "Could not parse glTF JSON chunk.",
    };
  }
}
