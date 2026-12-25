"use client";

import {
  BaseEdge,
  type Edge,
  type EdgeProps,
  Handle,
  type Node,
  type NodeProps,
  Position,
} from "@xyflow/react";
import {
  AlertCircle,
  Building2,
  GitBranch,
  Layers,
  Laptop,
  MapPin,
  Minus,
  Plus,
  Users,
} from "lucide-react";
import { memo } from "react";

import { cn } from "@/lib/utils";

import { humanize } from "./format";
import {
  hasDistinctCode,
  ORG_NODE_MIN_HEIGHT,
  ORG_NODE_WIDTH,
  type OrgEdgeKind,
  type OrgHierarchyTier,
  type OrgWaypoint,
} from "./org-layout";
import type { OrgKind, OrgTreeNode } from "./types";

export interface OrgNodeData extends Record<string, unknown> {
  unit: OrgTreeNode;
  tier: OrgHierarchyTier;
  orientation: "TB" | "LR";
  hasChildren: boolean;
  directChildCount: number;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
  selected: boolean;
  isMatch: boolean;
  isOnActivePath: boolean;
  dimmed: boolean;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (parentId: string) => void;
}

export type OrgFlowNode = Node<OrgNodeData, "organizationNode">;

export interface OrgEdgeData extends Record<string, unknown> {
  kind: OrgEdgeKind;
  busCoord: number;
  waypoints: OrgWaypoint[];
  active: boolean;
  isSearchPath: boolean;
  dimmed: boolean;
}

export type OrgFlowEdge = Edge<OrgEdgeData, "orgConnector">;

function getTierIcon(kind: OrgKind, tier: OrgHierarchyTier) {
  if (kind === "ORGANIZATION" || tier === "ROOT") return Building2;
  if (kind === "LOCATION") return MapPin;
  if (tier === "DIVISION") return Layers;
  return GitBranch;
}

function tierLabel(kind: OrgKind, tier: OrgHierarchyTier): string {
  if (kind === "ORGANIZATION") return "Organization";
  if (kind === "LOCATION") return "Location";
  if (tier === "DIVISION") return "Division";
  if (tier === "TEAM") return "Team";
  return "Department";
}

function buildRoundedOrthogonalPath(
  points: readonly OrgWaypoint[],
  radius = 10,
): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  // Remove duplicate consecutive points so corner rounding never produces NaN.
  const pts: OrgWaypoint[] = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const prev = pts[pts.length - 1];
    const curr = points[i];
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > 0.5) {
      pts.push(curr);
    }
  }
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;

  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 1 || len2 < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x - (v1x / len1) * r;
    const p1y = curr.y - (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    d += ` L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export const OrganizationNode = memo(function OrganizationNode({
  data,
}: NodeProps<OrgFlowNode>) {
  const {
    unit,
    tier,
    orientation,
    hasChildren,
    directChildCount,
    isCollapsed,
    hiddenDescendantCount,
    selected,
    isMatch,
    isOnActivePath,
    dimmed,
    canEdit,
    onSelect,
    onToggleCollapse,
    onAddChild,
  } = data;

  const isRoot = tier === "ROOT";
  const isDivision = tier === "DIVISION";
  const isTeam = tier === "TEAM";
  const Icon = getTierIcon(unit.kind, tier);
  const showCode = hasDistinctCode(unit);

  const totalAssets = unit.subtree.assetCount;
  const totalPeople = unit.subtree.personCount;
  const offlineDevices = unit.subtree.offlineDeviceCount;
  const hasFooter =
    directChildCount > 0 || totalPeople > 0 || totalAssets > 0 || offlineDevices > 0;

  return (
    <div
      aria-label={`${unit.name}, ${tierLabel(unit.kind, tier)}`}
      aria-pressed={selected}
      className={cn(
        "group relative flex cursor-pointer flex-col rounded-[10px] border text-left transition-[border-color,box-shadow,background-color,opacity] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#59cbe8]",
        isRoot
          ? "border-[#2885f1]/50 bg-[var(--org-surface-root)] text-white shadow-[0_8px_24px_rgba(0,0,0,0.34)]"
          : isDivision
            ? "border-[var(--org-border-strong)] bg-[var(--org-surface-division)] text-foreground shadow-[0_6px_18px_rgba(0,0,0,0.28)]"
            : isTeam
              ? "border-[var(--org-border-subtle)] bg-[var(--org-surface-team)] text-foreground shadow-[0_3px_10px_rgba(0,0,0,0.2)]"
              : "border-[var(--org-border-subtle)] bg-[var(--org-surface-department)] text-foreground shadow-[0_4px_14px_rgba(0,0,0,0.24)]",
        !selected && !isMatch && isOnActivePath && "border-[#59cbe8]/60",
        !selected && !isMatch && !isOnActivePath && "hover:border-[#59cbe8]/55",
        selected &&
          "border-2 border-[#2885f1] shadow-[0_0_0_3px_rgba(89,203,232,0.22),0_10px_28px_rgba(0,71,175,0.32)]",
        !selected &&
          isMatch &&
          "border-2 border-[#ffc942] shadow-[0_0_0_3px_rgba(255,201,66,0.18),0_8px_22px_rgba(0,0,0,0.3)]",
        dimmed && "opacity-30 hover:opacity-85",
      )}
      data-org-tier={tier}
      data-unit-id={unit.id}
      onClick={() => onSelect(unit.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(unit.id);
        }
      }}
      role="button"
      style={{ width: ORG_NODE_WIDTH, minHeight: ORG_NODE_MIN_HEIGHT }}
      tabIndex={0}
    >
      <Handle
        className="!pointer-events-none !size-1.5 !border-0 !bg-transparent !opacity-0"
        id="top"
        position={Position.Top}
        type="target"
      />
      <Handle
        className="!pointer-events-none !size-1.5 !border-0 !bg-transparent !opacity-0"
        id="left"
        position={Position.Left}
        type="target"
      />
      <Handle
        className="!pointer-events-none !size-1.5 !border-0 !bg-transparent !opacity-0"
        id="right"
        position={Position.Right}
        type="target"
      />

      {/* Restrained brand hierarchy indicator */}
      {isRoot && (
        <span
          aria-hidden="true"
          className="h-[3px] w-full shrink-0 rounded-t-[9px] bg-[#0047af]"
        />
      )}
      {isDivision && !isRoot && (
        <span
          aria-hidden="true"
          className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-[#2885f1]"
        />
      )}

      <div
        className={cn(
          "flex flex-1 flex-col justify-between gap-2 px-3.5",
          isRoot ? "pb-3 pt-2.5" : isTeam ? "py-2.5" : "py-3",
        )}
      >
        <div className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border",
              isRoot
                ? "border-[#59cbe8]/35 bg-[#0047af] text-white"
                : isDivision
                  ? "border-[#2885f1]/35 bg-[#2885f1]/15 text-[#59cbe8]"
                  : unit.kind === "LOCATION"
                    ? "border-[#59cbe8]/25 bg-[#59cbe8]/10 text-[#59cbe8]"
                    : "border-white/10 bg-white/[0.04] text-muted-foreground",
            )}
          >
            <Icon size={14} />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-1.5">
              <p
                className={cn(
                  "line-clamp-2 font-display leading-snug tracking-tight",
                  isRoot
                    ? "text-[15px] font-bold text-white"
                    : isDivision
                      ? "text-[15px] font-semibold text-foreground"
                      : isTeam
                        ? "text-[13.5px] font-semibold text-foreground/95"
                        : "text-[14px] font-semibold text-foreground",
                )}
                title={unit.name}
              >
                {unit.name}
              </p>

              {canEdit && (
                <button
                  aria-label={`Add child under ${unit.name}`}
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-[#2885f1]/20 hover:text-[#59cbe8] group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#59cbe8]"
                  onClick={(event) => {
                    event.stopPropagation();
                    onAddChild(unit.id);
                  }}
                  title="Add child unit"
                  type="button"
                >
                  <Plus size={13} />
                </button>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  "text-[10.5px] font-medium uppercase tracking-[0.08em]",
                  isRoot ? "text-[#59cbe8]" : "text-muted-foreground",
                )}
              >
                {tierLabel(unit.kind, tier)}
              </span>
              {showCode && (
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono text-[10px] leading-none",
                    isRoot
                      ? "bg-white/12 text-[#cfe8ff]"
                      : "bg-white/[0.06] text-muted-foreground",
                  )}
                >
                  {unit.code}
                </span>
              )}
              {isMatch && (
                <span className="rounded bg-[#ffc942]/18 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#ffc942]">
                  Match
                </span>
              )}
            </div>
          </div>
        </div>

        {hasFooter && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-[11px] tabular-nums",
              isRoot
                ? "border-white/12 text-[#cfe8ff]/90"
                : "border-white/[0.07] text-muted-foreground",
            )}
          >
            {directChildCount > 0 && (
              <span className="inline-flex items-center gap-1" title={`${directChildCount} direct sub-units`}>
                <span className="font-display font-semibold text-foreground">{directChildCount}</span>
                <span>{directChildCount === 1 ? "unit" : "units"}</span>
              </span>
            )}
            {totalPeople > 0 && (
              <span className="inline-flex items-center gap-1" title={`${totalPeople} people (incl. sub-units)`}>
                <Users className="opacity-70" size={11.5} />
                <span className={cn("font-display font-semibold", isRoot ? "text-white" : "text-foreground")}>
                  {totalPeople}
                </span>
              </span>
            )}
            {totalAssets > 0 && (
              <span className="inline-flex items-center gap-1" title={`${totalAssets} IT assets (incl. sub-units)`}>
                <Laptop className="opacity-70" size={11.5} />
                <span className={cn("font-display font-semibold", isRoot ? "text-white" : "text-foreground")}>
                  {totalAssets}
                </span>
              </span>
            )}
            {offlineDevices > 0 && (
              <span
                className="ml-auto inline-flex items-center gap-1 font-medium text-rose-300"
                title={`${offlineDevices} offline Wazuh device(s)`}
              >
                <AlertCircle size={11.5} />
                {offlineDevices}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Expand / Collapse button positioned cleanly on the outgoing side */}
      {hasChildren && (
        <button
          aria-expanded={!isCollapsed}
          aria-label={isCollapsed ? `Expand ${unit.name}` : `Collapse ${unit.name}`}
          className={cn(
            "absolute z-10 inline-flex h-[22px] min-w-[22px] cursor-pointer items-center justify-center gap-0.5 rounded-full border border-[var(--org-border-strong)] bg-[#0b1625] px-1.5 font-display text-[10.5px] font-semibold text-[#59cbe8] shadow-[0_3px_10px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#0047af] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#59cbe8]",
            orientation === "TB"
              ? "bottom-[-12px] left-1/2 -translate-x-1/2"
              : "right-[-13px] top-1/2 -translate-y-1/2",
          )}
          onClick={(event) => {
            event.stopPropagation();
            onToggleCollapse(unit.id);
          }}
          title={isCollapsed ? `Expand ${hiddenDescendantCount} sub-units` : `Collapse ${humanize(unit.kind).toLowerCase()}`}
          type="button"
        >
          {isCollapsed ? `+${hiddenDescendantCount}` : <Minus size={11} strokeWidth={2.5} />}
        </button>
      )}

      <Handle
        className="!pointer-events-none !size-1.5 !border-0 !bg-transparent !opacity-0"
        id="bottom"
        position={Position.Bottom}
        type="source"
      />
      <Handle
        className="!pointer-events-none !size-1.5 !border-0 !bg-transparent !opacity-0"
        id="right"
        position={Position.Right}
        type="source"
      />
    </div>
  );
});

export const OrgConnectorEdge = memo(function OrgConnectorEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<OrgFlowEdge>) {
  const kind = data?.kind ?? "TB";
  const busCoord = data?.busCoord;
  const active = Boolean(data?.active);
  const isSearchPath = Boolean(data?.isSearchPath);
  const dimmed = Boolean(data?.dimmed);

  let points: OrgWaypoint[];
  if (kind === "SPINE_LEFT" || kind === "SPINE_RIGHT") {
    const spineX = busCoord ?? sourceX;
    points = [
      { x: sourceX, y: sourceY },
      { x: spineX, y: targetY },
      { x: targetX, y: targetY },
    ];
  } else if (kind === "LR") {
    const busX = busCoord ?? (sourceX + targetX) / 2;
    points =
      Math.abs(sourceY - targetY) < 0.5
        ? [
            { x: sourceX, y: sourceY },
            { x: targetX, y: targetY },
          ]
        : [
            { x: sourceX, y: sourceY },
            { x: busX, y: sourceY },
            { x: busX, y: targetY },
            { x: targetX, y: targetY },
          ];
  } else {
    const busY = busCoord ?? (sourceY + targetY) / 2;
    points =
      Math.abs(sourceX - targetX) < 0.5
        ? [
            { x: sourceX, y: sourceY },
            { x: targetX, y: targetY },
          ]
        : [
            { x: sourceX, y: sourceY },
            { x: sourceX, y: busY },
            { x: targetX, y: busY },
            { x: targetX, y: targetY },
          ];
  }

  const path = buildRoundedOrthogonalPath(points, kind.startsWith("SPINE") ? 8 : 10);
  const stroke = isSearchPath
    ? "var(--org-search-accent)"
    : active
      ? "var(--org-connector-active)"
      : "var(--org-connector)";

  return (
    <BaseEdge
      id={id}
      path={path}
      style={{
        stroke,
        strokeWidth: active || isSearchPath ? 2.4 : 1.6,
        opacity: dimmed ? 0.18 : 1,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      }}
    />
  );
});
