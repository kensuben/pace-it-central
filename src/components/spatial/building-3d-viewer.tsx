"use client";

import {
  Box,
  Eye,
  EyeOff,
  Layers,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import {
  computeFloorElevation,
  DEFAULT_CAMERA_3D,
  projectPoint3D,
  resolveFloorVisibility,
  resolveVisibleGlbNodes,
  type Camera3D,
  type FloorIsolationMode,
  type SpatialEntityRef,
} from "@/domain/spatial/scene3d";
import { Button } from "@/components/ui/button";

type LocalPoint = { x: number; y: number };

interface SpatialZone3D {
  id: string;
  areaM2: number | null;
  geometryJson:
    | { type: "POLYGON"; rings: LocalPoint[][] }
    | {
        type: "RECTANGLE";
        origin: LocalPoint;
        widthMeters: number;
        heightMeters: number;
      };
  zone: { id?: string; code: string; name: string };
}

interface Rack3D {
  id: string;
  rackId: string;
  xMeters: number;
  yMeters: number;
  zMeters?: number;
  widthMeters: number;
  depthMeters: number;
  heightMeters: number;
  rotationDegrees: number;
  rack: { code: string; name: string; rackUnits: number };
  zone: { code: string };
}

interface Device3D {
  id: string;
  deviceInstanceId: string;
  xMeters: number;
  yMeters: number;
  zMeters?: number;
  device: { hostname: string; model: { category: string; modelName?: string } };
}

interface Floor3D {
  id: string;
  code: string;
  name: string;
  level: number;
  elevationMeters: number | null;
  spatialZones: SpatialZone3D[];
  rackPlacements: Rack3D[];
  devicePlacements: Device3D[];
}

interface Riser3D {
  id: string;
  code: string;
  name: string;
  type: string;
  xMeters: number | null;
  yMeters: number | null;
}

interface BuildingModel3DInfo {
  id: string;
  name: string;
  status: string;
  runtimeFormat: string;
  nodeMappings: Array<{
    sceneNodeName: string;
    semanticType: string;
    floorId: string | null;
    zoneId: string | null;
  }>;
}

interface CableRoute3D {
  id: string;
  routeType: string;
  calculatedLengthMeters: number | null;
  points: Array<{
    floorId: string;
    xMeters: number;
    yMeters: number;
    zMeters: number;
    riserId: string | null;
  }>;
}

interface BuildingSpatialPayload {
  building: {
    id: string;
    code: string;
    name: string;
    floors: Floor3D[];
    risers: Riser3D[];
    buildingModels3D: BuildingModel3DInfo[];
  };
  scenarioId: string;
  cableRoutes: CableRoute3D[];
}

interface Building3DViewerProps {
  buildingId: string;
  scenarioId: string;
  activeFloorId: string;
  selectedEntity: SpatialEntityRef | null;
  onSelectEntity: (entity: SpatialEntityRef | null) => void;
  onJumpToFloor?: (floorId: string) => void;
}

const VIEWPORT = { width: 760, height: 480 };

function categoryColor(category: string): string {
  switch (category) {
    case "FIREWALL":
      return "#f43f5e";
    case "CORE_SWITCH":
      return "#59cbe8";
    case "DISTRIBUTION_SWITCH":
    case "ACCESS_SWITCH":
      return "#2885f1";
    case "SERVER":
      return "#a78bfa";
    case "ACCESS_POINT":
      return "#34d399";
    default:
      return "#fecd42";
  }
}

function zonePoints(geometry: SpatialZone3D["geometryJson"]): LocalPoint[] {
  if (geometry.type === "RECTANGLE") {
    const { origin, widthMeters, heightMeters } = geometry;
    return [
      origin,
      { x: origin.x + widthMeters, y: origin.y },
      { x: origin.x + widthMeters, y: origin.y + heightMeters },
      { x: origin.x, y: origin.y + heightMeters },
    ];
  }
  return geometry.rings[0] ?? [];
}

export function Building3DViewer({
  buildingId,
  scenarioId,
  activeFloorId,
  selectedEntity,
  onSelectEntity,
  onJumpToFloor,
}: Readonly<Building3DViewerProps>) {
  const [data, setData] = useState<BuildingSpatialPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<FloorIsolationMode>("XRAY");
  const [camera, setCamera] = useState<Camera3D>(DEFAULT_CAMERA_3D);
  const [hiddenFloorIds, setHiddenFloorIds] = useState<ReadonlySet<string>>(new Set());
  const [showGlbInspector, setShowGlbInspector] = useState(false);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(
      `/api/buildings/${encodeURIComponent(buildingId)}/spatial-3d?scenarioId=${encodeURIComponent(scenarioId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          data?: BuildingSpatialPayload;
          errors?: { message?: string }[];
        } | null;
        if (!response.ok || !body?.data) {
          throw new Error(body?.errors?.[0]?.message ?? "Could not load 3D building scene.");
        }
        setData(body.data);
        setError(null);
      })
      .catch((cause) => {
        if ((cause as { name?: string }).name !== "AbortError") {
          setError(cause instanceof Error ? cause.message : "Request failed.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [buildingId, scenarioId]);

  const floorExplodeMeters = camera.floorExplodeMeters;
  const scene = useMemo(() => {
    if (!data) return null;
    const floors = data.building.floors;
    let minX = 0;
    let maxX = 24;
    let minY = 0;
    let maxY = 18;
    const allX: number[] = [];
    const allY: number[] = [];
    for (const floor of floors) {
      for (const zone of floor.spatialZones) {
        for (const p of zonePoints(zone.geometryJson)) {
          allX.push(p.x);
          allY.push(p.y);
        }
      }
      for (const rack of floor.rackPlacements) {
        allX.push(rack.xMeters);
        allY.push(rack.yMeters);
      }
      for (const device of floor.devicePlacements) {
        allX.push(device.xMeters);
        allY.push(device.yMeters);
      }
    }
    if (allX.length > 0) {
      minX = Math.min(...allX) - 2;
      maxX = Math.max(...allX) + 2;
      minY = Math.min(...allY) - 2;
      maxY = Math.max(...allY) + 2;
    }

    const elevationByFloor = new Map<string, number>();
    const elevations: number[] = [];
    floors.forEach((floor, index) => {
      const z = computeFloorElevation(floor, index, floorExplodeMeters);
      elevationByFloor.set(floor.id, z);
      elevations.push(z);
    });
    const minZ = elevations.length ? Math.min(...elevations) : 0;
    const maxZ = elevations.length ? Math.max(...elevations) : 0;

    return {
      floors,
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      elevationByFloor,
      center: {
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        z: (minZ + maxZ) / 2,
      },
    };
  }, [data, floorExplodeMeters]);

  const selectedDetails = (() => {
    if (!selectedEntity || !data) return null;
    for (const floor of data.building.floors) {
      if (floor.id !== selectedEntity.floorId) continue;
      if (selectedEntity.kind === "device") {
        const device = floor.devicePlacements.find((d) => d.deviceInstanceId === selectedEntity.id);
        if (device) {
          return {
            title: device.device.hostname,
            subtitle: `${device.device.model.category} · Floor ${floor.code}`,
            coords: `X=${device.xMeters.toFixed(2)}m · Y=${device.yMeters.toFixed(2)}m · Z=${(device.zMeters ?? 0).toFixed(2)}m`,
            href: `/inventory/${device.deviceInstanceId}?scenarioId=${encodeURIComponent(scenarioId)}`,
          };
        }
      }
      if (selectedEntity.kind === "rack") {
        const rack = floor.rackPlacements.find((r) => r.id === selectedEntity.id);
        if (rack) {
          return {
            title: `${rack.rack.code} (${rack.rack.rackUnits}U)`,
            subtitle: `Zone ${rack.zone.code} · Floor ${floor.code}`,
            coords: `X=${rack.xMeters.toFixed(2)}m · Y=${rack.yMeters.toFixed(2)}m · H=${rack.heightMeters.toFixed(1)}m`,
            href: null,
          };
        }
      }
      if (selectedEntity.kind === "zone") {
        const zone = floor.spatialZones.find((z) => z.id === selectedEntity.id);
        if (zone) {
          return {
            title: `${zone.zone.code} — ${zone.zone.name}`,
            subtitle: `Spatial Zone · Floor ${floor.code}`,
            coords: zone.areaM2 !== null ? `Area ${zone.areaM2.toFixed(2)} m²` : "Polygon/Rect zone",
            href: null,
          };
        }
      }
    }
    return null;
  })();

  const glbSummary = useMemo(() => {
    const model = data?.building.buildingModels3D?.[0];
    if (!model) return null;
    const isolation = resolveVisibleGlbNodes(
      model.nodeMappings,
      activeFloorId,
      mode,
      hiddenFloorIds,
    );
    return { model, isolation };
  }, [data, activeFloorId, mode, hiddenFloorIds]);

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      yaw: camera.yawDeg,
      pitch: camera.pitchDeg,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    setCamera((current) => ({
      ...current,
      yawDeg: drag.yaw + dx * 0.45,
      pitchDeg: Math.max(8, Math.min(82, drag.pitch + dy * 0.35)),
    }));
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  function toggleFloorVisibility(floorId: string) {
    setHiddenFloorIds((current) => {
      const next = new Set(current);
      if (next.has(floorId)) next.delete(floorId);
      else next.add(floorId);
      return next;
    });
  }

  const project = (x: number, y: number, z: number) =>
    projectPoint3D({ x, y, z }, scene!.center, camera, VIEWPORT);

  const toPointsAttr = (pts: LocalPoint[], z: number) =>
    pts
      .map((p) => {
        const pr = project(p.x, p.y, z);
        return `${pr.sx.toFixed(1)},${pr.sy.toFixed(1)}`;
      })
      .join(" ");

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/85 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Box className="text-[#59cbe8]" size={16} />
          <h2 className="font-display text-sm font-semibold text-foreground">
            3D Building &amp; Floor Isolation
          </h2>
          {glbSummary && (
            <button
              className="cursor-pointer rounded-full border border-[#59cbe8]/35 bg-[#59cbe8]/10 px-2 py-0.5 text-[11px] text-[#59cbe8] hover:bg-[#59cbe8]/20"
              onClick={() => setShowGlbInspector((v) => !v)}
              type="button"
            >
              GLB {glbSummary.model.name}: {glbSummary.isolation.visibleNodes.length} visible ·{" "}
              {glbSummary.isolation.dimmedNodes.length} dim
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["ISOLATED", "Isolated"],
              ["XRAY", "X-Ray"],
              ["STACKED", "All Floors"],
            ] as const
          ).map(([value, label]) => (
            <button
              className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                mode === value
                  ? "border-[#59cbe8]/50 bg-[#2885f1] text-white"
                  : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
              }`}
              key={value}
              onClick={() => setMode(value)}
              type="button"
            >
              {label}
            </button>
          ))}
          <Button
            onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(2.8, c.zoom + 0.2) }))}
            size="sm"
            type="button"
            variant="outline"
          >
            <ZoomIn size={13} />
          </Button>
          <Button
            onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.45, c.zoom - 0.2) }))}
            size="sm"
            type="button"
            variant="outline"
          >
            <ZoomOut size={13} />
          </Button>
          <Button
            onClick={() => setCamera(DEFAULT_CAMERA_3D)}
            size="sm"
            type="button"
            variant="outline"
          >
            <RotateCcw size={13} />
          </Button>
        </div>
      </div>

      {data && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex items-center gap-1 text-muted-foreground">
            <Layers size={13} /> Floors:
          </span>
          {data.building.floors.map((floor) => {
            const hidden = hiddenFloorIds.has(floor.id);
            const active = floor.id === activeFloorId;
            return (
              <div
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                  active
                    ? "border-[#59cbe8]/50 bg-[#2885f1]/15 text-[#59cbe8]"
                    : "border-border bg-secondary/40 text-muted-foreground"
                }`}
                key={floor.id}
              >
                <button
                  className="cursor-pointer font-medium hover:underline"
                  onClick={() => onJumpToFloor?.(floor.id)}
                  type="button"
                >
                  {floor.code}
                </button>
                <button
                  aria-label={hidden ? `Show floor ${floor.code}` : `Hide floor ${floor.code}`}
                  className="cursor-pointer opacity-70 hover:opacity-100"
                  onClick={() => toggleFloorVisibility(floor.id)}
                  type="button"
                >
                  {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              </div>
            );
          })}
          <label className="ml-auto flex items-center gap-2 text-muted-foreground">
            Spacing {camera.floorExplodeMeters.toFixed(1)}m
            <input
              max={8}
              min={0}
              onChange={(event) =>
                setCamera((c) => ({ ...c, floorExplodeMeters: Number(event.target.value) }))
              }
              step={0.5}
              type="range"
              value={camera.floorExplodeMeters}
            />
          </label>
        </div>
      )}

      {showGlbInspector && glbSummary && (
        <div className="space-y-2 rounded-lg border border-[#59cbe8]/30 bg-[#0c1522] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#59cbe8]">
              GLB Node Isolation Inspector — {glbSummary.model.name} ({mode})
            </span>
            <a
              className="text-[#59cbe8] hover:underline"
              href={`/api/buildings/${encodeURIComponent(buildingId)}/models-3d/${encodeURIComponent(glbSummary.model.id)}/asset`}
            >
              Download .glb ↓
            </a>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <p className="font-semibold text-emerald-300">
                Visible ({glbSummary.isolation.visibleNodes.length})
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {glbSummary.isolation.visibleNodes.join(", ") || "—"}
              </p>
            </div>
            <div>
              <p className="font-semibold text-amber-300">
                Dimmed ({glbSummary.isolation.dimmedNodes.length})
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {glbSummary.isolation.dimmedNodes.join(", ") || "—"}
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-400">
                Hidden ({glbSummary.isolation.hiddenNodes.length})
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {glbSummary.isolation.hiddenNodes.join(", ") || "—"}
              </p>
            </div>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      {loading && !scene ? (
        <div className="flex h-[380px] items-center justify-center rounded-xl border border-border bg-[#08101a] text-sm text-muted-foreground">
          Loading 3D building scene…
        </div>
      ) : scene && data ? (
        <div className="relative overflow-hidden rounded-xl border border-border bg-[#08101a]">
          <svg
            aria-label="3D Building Spatial Viewport"
            className="h-[400px] w-full cursor-grab select-none active:cursor-grabbing"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            viewBox={`0 0 ${VIEWPORT.width} ${VIEWPORT.height}`}
          >
            {/* Vertical building risers */}
            {data.building.risers
              .filter((riser) => riser.xMeters !== null && riser.yMeters !== null)
              .map((riser) => {
                const top = project(riser.xMeters!, riser.yMeters!, scene.maxZ + 1.5);
                const bottom = project(riser.xMeters!, riser.yMeters!, scene.minZ);
                return (
                  <g key={riser.id}>
                    <line
                      stroke="#59cbe8"
                      strokeDasharray="4 4"
                      strokeOpacity={0.5}
                      strokeWidth={2}
                      x1={bottom.sx}
                      x2={top.sx}
                      y1={bottom.sy}
                      y2={top.sy}
                    />
                    <text
                      fill="#59cbe8"
                      fontSize={9}
                      opacity={0.75}
                      x={top.sx + 4}
                      y={top.sy}
                    >
                      {riser.code}
                    </text>
                  </g>
                );
              })}

            {/* Floors back-to-front by elevation */}
            {scene.floors.map((floor) => {
              const vis = resolveFloorVisibility(
                floor.id,
                activeFloorId,
                mode,
                hiddenFloorIds,
              );
              if (!vis.visible) return null;
              const z = scene.elevationByFloor.get(floor.id) ?? 0;
              const isActive = floor.id === activeFloorId;
              const slabCorners: LocalPoint[] = [
                { x: scene.minX, y: scene.minY },
                { x: scene.maxX, y: scene.minY },
                { x: scene.maxX, y: scene.maxY },
                { x: scene.minX, y: scene.maxY },
              ];
              const labelPt = project(scene.minX, scene.minY, z);

              return (
                <g
                  key={floor.id}
                  opacity={vis.opacity}
                  style={{ pointerEvents: vis.interactive ? "auto" : "none" }}
                >
                  <polygon
                    fill={isActive ? "rgba(40, 133, 241, 0.14)" : "rgba(17, 28, 43, 0.55)"}
                    points={toPointsAttr(slabCorners, z)}
                    stroke={isActive ? "#59cbe8" : "rgba(143, 168, 194, 0.35)"}
                    strokeWidth={isActive ? 1.8 : 1}
                  />
                  <text
                    fill={isActive ? "#59cbe8" : "#94a3b8"}
                    fontSize={11}
                    fontWeight={isActive ? 700 : 500}
                    x={labelPt.sx + 6}
                    y={labelPt.sy - 6}
                  >
                    {floor.code} · {floor.name}
                  </text>

                  {/* Spatial zones */}
                  {floor.spatialZones.map((zone) => {
                    const selected =
                      selectedEntity?.kind === "zone" && selectedEntity.id === zone.id;
                    const pts = zonePoints(zone.geometryJson);
                    if (pts.length < 3) return null;
                    return (
                      <polygon
                        className="cursor-pointer"
                        fill={
                          selected
                            ? "rgba(89, 203, 232, 0.38)"
                            : "rgba(56, 189, 248, 0.16)"
                        }
                        key={zone.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectEntity({ kind: "zone", id: zone.id, floorId: floor.id });
                        }}
                        points={toPointsAttr(pts, z + 0.05)}
                        stroke={selected ? "#59cbe8" : "rgba(56, 189, 248, 0.65)"}
                        strokeWidth={selected ? 2.4 : 1.1}
                      />
                    );
                  })}

                  {/* Rack cuboids */}
                  {floor.rackPlacements.map((rack) => {
                    const selected =
                      selectedEntity?.kind === "rack" && selectedEntity.id === rack.id;
                    const hw = rack.widthMeters / 2;
                    const hd = rack.depthMeters / 2;
                    const topZ = z + Math.max(1.2, rack.heightMeters);
                    const base: LocalPoint[] = [
                      { x: rack.xMeters - hw, y: rack.yMeters - hd },
                      { x: rack.xMeters + hw, y: rack.yMeters - hd },
                      { x: rack.xMeters + hw, y: rack.yMeters + hd },
                      { x: rack.xMeters - hw, y: rack.yMeters + hd },
                    ];
                    const centerTop = project(rack.xMeters, rack.yMeters, topZ);
                    return (
                      <g
                        className="cursor-pointer"
                        key={rack.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectEntity({ kind: "rack", id: rack.id, floorId: floor.id });
                        }}
                      >
                        <polygon
                          fill={selected ? "rgba(89, 203, 232, 0.5)" : "rgba(139, 92, 246, 0.45)"}
                          points={toPointsAttr(base, z + 0.05)}
                          stroke={selected ? "#59cbe8" : "#c4b5fd"}
                          strokeWidth={selected ? 2 : 1}
                        />
                        <polygon
                          fill={selected ? "rgba(89, 203, 232, 0.72)" : "rgba(167, 139, 250, 0.7)"}
                          points={toPointsAttr(base, topZ)}
                          stroke={selected ? "#59cbe8" : "#ede9fe"}
                          strokeWidth={selected ? 2 : 1}
                        />
                        <text
                          fill={selected ? "#59cbe8" : "#e9d5ff"}
                          fontSize={9}
                          fontWeight={600}
                          x={centerTop.sx + 5}
                          y={centerTop.sy - 2}
                        >
                          {rack.rack.code}
                        </text>
                      </g>
                    );
                  })}

                  {/* Device pins */}
                  {floor.devicePlacements.map((device) => {
                    const selected =
                      selectedEntity?.kind === "device" &&
                      selectedEntity.id === device.deviceInstanceId;
                    const base = project(device.xMeters, device.yMeters, z + 0.05);
                    const top = project(
                      device.xMeters,
                      device.yMeters,
                      z + 1.1 + (device.zMeters ?? 0),
                    );
                    const color = categoryColor(device.device.model.category);
                    return (
                      <g
                        className="cursor-pointer"
                        key={device.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectEntity({
                            kind: "device",
                            id: device.deviceInstanceId,
                            floorId: floor.id,
                          });
                        }}
                      >
                        <line
                          stroke={selected ? "#59cbe8" : color}
                          strokeOpacity={0.85}
                          strokeWidth={selected ? 3 : 1.8}
                          x1={base.sx}
                          x2={top.sx}
                          y1={base.sy}
                          y2={top.sy}
                        />
                        {selected && (
                          <circle
                            cx={top.sx}
                            cy={top.sy}
                            fill="none"
                            r={10}
                            stroke="#59cbe8"
                            strokeWidth={2}
                          />
                        )}
                        <circle
                          cx={top.sx}
                          cy={top.sy}
                          fill={selected ? "#59cbe8" : color}
                          r={selected ? 6 : 4.5}
                          stroke="#08101a"
                          strokeWidth={1.2}
                        />
                        <text
                          fill={selected ? "#59cbe8" : "#f1f5f9"}
                          fontSize={selected ? 10 : 8.5}
                          fontWeight={selected ? 700 : 500}
                          x={top.sx + 7}
                          y={top.sy + 3}
                        >
                          {device.device.hostname}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* Cable routes across visible floors */}
            {data.cableRoutes.map((route) => {
              const pts = route.points
                .filter((point) => !hiddenFloorIds.has(point.floorId))
                .filter((point) =>
                  mode === "ISOLATED" ? point.floorId === activeFloorId : true,
                )
                .map((point) => {
                  const z =
                    (scene.elevationByFloor.get(point.floorId) ?? 0) + point.zMeters + 0.2;
                  const pr = project(point.xMeters, point.yMeters, z);
                  return `${pr.sx.toFixed(1)},${pr.sy.toFixed(1)}`;
                });
              if (pts.length < 2) return null;
              return (
                <polyline
                  fill="none"
                  key={route.id}
                  points={pts.join(" ")}
                  stroke="#f99a18"
                  strokeOpacity={0.85}
                  strokeWidth={2.2}
                />
              );
            })}
          </svg>

          <p className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-muted-foreground">
            Drag to orbit · Click any zone, rack, or device to sync with 2D floor plan
          </p>

          {selectedDetails && (
            <div className="absolute right-3 bottom-3 max-w-xs rounded-lg border border-[#59cbe8]/45 bg-[#0b121c]/95 p-3 text-xs shadow-xl backdrop-blur-md">
              <p className="font-semibold text-[#59cbe8]">{selectedDetails.title}</p>
              <p className="text-muted-foreground">{selectedDetails.subtitle}</p>
              <p className="mt-1 font-mono text-[11px] text-foreground">{selectedDetails.coords}</p>
              <div className="mt-2 flex items-center gap-2">
                {selectedDetails.href && (
                  <Link
                    className="text-[#59cbe8] hover:underline"
                    href={selectedDetails.href}
                  >
                    Open device →
                  </Link>
                )}
                <button
                  className="ml-auto cursor-pointer text-muted-foreground hover:text-foreground"
                  onClick={() => onSelectEntity(null)}
                  type="button"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
