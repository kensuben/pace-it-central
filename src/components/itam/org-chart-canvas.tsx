"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import {
  ArrowDownUp,
  ArrowLeftRight,
  Building2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Laptop,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Pencil,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { humanize } from "./format";
import {
  computeOrgChartLayout,
  findMatchingUnitIds,
  ORG_NODE_HEIGHT,
  ORG_NODE_WIDTH,
  type OrgChartFilter,
  type OrgOrientation,
} from "./org-layout";
import { Badge, type Tone } from "./status-badges";
import type { OrgKind, OrgTreeNode, OrgUnit } from "./types";

interface OrgNodeData extends Record<string, unknown> {
  unit: OrgTreeNode;
  orientation: OrgOrientation;
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
  selected: boolean;
  isMatch: boolean;
  dimmed: boolean;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (parentId: string) => void;
}

type OrgFlowNode = Node<OrgNodeData, "orgUnit">;

const KIND_STYLES: Record<
  OrgKind,
  {
    topBar: string;
    surface: string;
    iconBox: string;
    tone: Tone;
    Icon: typeof Building2;
    minimap: string;
  }
> = {
  ORGANIZATION: {
    topBar: "from-[#0047af] via-[#2885f1] to-[#59cbe8]",
    surface:
      "from-[#0d2852]/95 via-[#0f223d]/95 to-[#0d192b]/95 border-[#2885f1]/45",
    iconBox: "border-[#59cbe8]/35 bg-[#0047af]/55 text-[#6ce0ff]",
    tone: "blue",
    Icon: Building2,
    minimap: "#2885f1",
  },
  LOCATION: {
    topBar: "from-[#2885f1] to-[#59cbe8]",
    surface: "from-[#12263f]/95 to-[#0d1a2c]/95 border-[#59cbe8]/30",
    iconBox: "border-[#59cbe8]/30 bg-[#59cbe8]/15 text-[#6ce0ff]",
    tone: "violet",
    Icon: MapPin,
    minimap: "#59cbe8",
  },
  DEPARTMENT: {
    topBar: "from-[#2885f1]/60 via-[#2885f1]/20 to-transparent",
    surface: "from-[#142235]/95 to-[#0f1928]/95 border-border",
    iconBox: "border-white/12 bg-white/[0.06] text-[#9ec5ea]",
    tone: "gray",
    Icon: Layers,
    minimap: "#3b5877",
  },
};

function OrgUnitCardNode({ data }: NodeProps<OrgFlowNode>) {
  const {
    unit,
    orientation,
    hasChildren,
    isCollapsed,
    hiddenDescendantCount,
    selected,
    isMatch,
    dimmed,
    canEdit,
    onSelect,
    onToggleCollapse,
    onAddChild,
  } = data;

  const style = KIND_STYLES[unit.kind];
  const Icon = style.Icon;
  const totalAssets = unit.subtree.assetCount;
  const totalPeople = unit.subtree.personCount;
  const activeDevices = unit.subtree.activeDeviceCount;
  const offlineDevices = unit.subtree.offlineDeviceCount;

  const targetPos = orientation === "TB" ? Position.Top : Position.Left;
  const sourcePos = orientation === "TB" ? Position.Bottom : Position.Right;

  return (
    <div
      className={cn(
        "group relative flex cursor-pointer flex-col overflow-visible rounded-xl border bg-gradient-to-b text-left shadow-[0_10px_28px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.06)] transition-all duration-150",
        style.surface,
        selected &&
          "border-[#59cbe8] ring-2 ring-[#59cbe8]/45 shadow-[0_0_0_1px_rgba(89,203,232,0.5),0_14px_38px_rgba(0,71,175,0.45)]",
        !selected &&
          isMatch &&
          "border-[#fecd42] ring-2 ring-[#fecd42]/40 shadow-[0_12px_32px_rgba(254,205,66,0.18)]",
        !selected && !isMatch && "hover:border-[#59cbe8]/55",
        dimmed && "opacity-35 hover:opacity-80",
      )}
      onClick={() => onSelect(unit.id)}
      role="button"
      style={{ width: ORG_NODE_WIDTH, height: ORG_NODE_HEIGHT }}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(unit.id);
        }
      }}
    >
      <Handle
        className="!size-2 !border-[#0b121c] !bg-[#59cbe8]/60"
        position={targetPos}
        type="target"
      />

      {/* Signature top accent hairline */}
      <span
        aria-hidden="true"
        className={cn("h-[3px] w-full rounded-t-[11px] bg-gradient-to-r", style.topBar)}
      />

      <div className="flex flex-1 flex-col justify-between px-3 pb-2.5 pt-2">
        {/* Header row */}
        <div className="flex items-start gap-2">
          <span
            className={cn(
              "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border",
              style.iconBox,
            )}
          >
            <Icon size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-1">
              <p className="truncate font-display text-[14px] font-semibold leading-tight text-white">
                {unit.name}
              </p>
              {canEdit && (
                <button
                  aria-label={`Add child under ${unit.name}`}
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border border-transparent text-muted-foreground opacity-0 transition-all hover:border-[#59cbe8]/40 hover:bg-[#2885f1]/25 hover:text-[#6ce0ff] group-hover:opacity-100 focus-visible:opacity-100"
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
            <div className="mt-1 flex items-center gap-1.5">
              <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wide text-[#abe3fe]/85">
                {unit.code}
              </span>
              <span className="truncate text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                {humanize(unit.kind)}
              </span>
            </div>
          </div>
        </div>

        {/* Metrics footer */}
        <div className="flex items-center justify-between border-t border-white/[0.07] pt-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3 tabular-nums">
            <span className="inline-flex items-center gap-1" title="Assets (incl. sub-units)">
              <Laptop className="opacity-70" size={12} />
              <span className="font-medium text-foreground">{totalAssets}</span>
            </span>
            <span className="inline-flex items-center gap-1" title="People (incl. sub-units)">
              <Users className="opacity-70" size={12} />
              <span className="font-medium text-foreground">{totalPeople}</span>
            </span>
          </div>
          <span
            className="inline-flex items-center gap-1.5 tabular-nums"
            title="Active / Offline Wazuh devices"
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                offlineDevices > 0
                  ? "bg-rose-400"
                  : activeDevices > 0
                    ? "bg-emerald-400"
                    : "bg-slate-500",
              )}
            />
            <span className="text-emerald-300">{activeDevices}</span>
            <span className="opacity-40">/</span>
            <span className={offlineDevices > 0 ? "text-rose-300" : undefined}>
              {offlineDevices}
            </span>
          </span>
        </div>
      </div>

      {/* Expand/collapse pill */}
      {hasChildren && (
        <button
          aria-label={isCollapsed ? `Expand ${unit.name}` : `Collapse ${unit.name}`}
          className={cn(
            "absolute z-10 inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-full border border-[#59cbe8]/40 bg-[#0d1c30] px-2 text-[10px] font-semibold text-[#6ce0ff] shadow-[0_4px_12px_rgba(0,0,0,0.5)] transition-all hover:scale-105 hover:bg-[#0047af] hover:text-white",
            orientation === "TB"
              ? "bottom-[-11px] left-1/2 -translate-x-1/2"
              : "right-[-14px] top-1/2 -translate-y-1/2",
          )}
          onClick={(event) => {
            event.stopPropagation();
            onToggleCollapse(unit.id);
          }}
          type="button"
        >
          {isCollapsed ? (
            <>+{hiddenDescendantCount}</>
          ) : (
            <ChevronUp size={11} />
          )}
        </button>
      )}

      <Handle
        className="!size-2 !border-[#0b121c] !bg-[#59cbe8]/60"
        position={sourcePos}
        type="source"
      />
    </div>
  );
}

const NODE_TYPES = { orgUnit: OrgUnitCardNode };

interface CanvasProps {
  chartMode: OrgChartFilter;
  units: OrgUnit[];
  tree: OrgTreeNode[];
  canEdit: boolean;
  onAddChild: (parentId: string) => void;
  onEdit: (unit: OrgUnit) => void;
  onDelete: (unit: OrgUnit) => void;
}

function OrgChartInner({
  chartMode,
  units,
  tree,
  canEdit,
  onAddChild,
  onEdit,
  onDelete,
}: CanvasProps) {
  const { fitView } = useReactFlow();
  const [orientation, setOrientation] = useState<OrgOrientation>("TB");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showMinimap, setShowMinimap] = useState(false);

  const visibleUnits = useMemo(
    () => units.filter((u) => u.kind === "ORGANIZATION" || u.kind === chartMode),
    [units, chartMode],
  );
  const byId = useMemo(
    () => new Map(units.map((unit) => [unit.id, unit])),
    [units],
  );
  const childrenByParent = useMemo(() => {
    const map = new Map<string, OrgUnit[]>();
    for (const unit of visibleUnits) {
      if (!unit.parentId) continue;
      const list = map.get(unit.parentId);
      if (list) list.push(unit);
      else map.set(unit.parentId, [unit]);
    }
    return map;
  }, [visibleUnits]);

  const matchIds = useMemo(
    () => findMatchingUnitIds(visibleUnits, search),
    [visibleUnits, search],
  );
  const hasSearch = search.trim().length > 0;

  const layout = useMemo(
    () => computeOrgChartLayout(tree, { orientation, collapsedIds }),
    [tree, orientation, collapsedIds],
  );

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const focusNode = useCallback(
    (id: string) => {
      setSelectedId(id);
      requestAnimationFrame(() => {
        void fitView({ nodes: [{ id }], duration: 350, maxZoom: 1.1, padding: 0.45 });
      });
    },
    [fitView],
  );

  const fitAll = useCallback(() => {
    void fitView({ duration: 320, padding: 0.16, maxZoom: 1.05 });
  }, [fitView]);

  const collapseSubLevels = useCallback(() => {
    const ids = new Set<string>();
    const walk = (node: OrgTreeNode, depth: number) => {
      if (depth >= 2 && node.children.length > 0) ids.add(node.id);
      for (const child of node.children) walk(child, depth + 1);
    };
    for (const root of tree) walk(root, 0);
    setCollapsedIds(ids);
    requestAnimationFrame(() => fitAll());
  }, [tree, fitAll]);

  const expandAll = useCallback(() => {
    setCollapsedIds(new Set());
    requestAnimationFrame(() => fitAll());
  }, [fitAll]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedId(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const nodes: OrgFlowNode[] = useMemo(
    () =>
      layout.nodes.map((item) => ({
        id: item.node.id,
        type: "orgUnit",
        position: { x: item.x, y: item.y },
        draggable: false,
        data: {
          unit: item.node,
          orientation,
          hasChildren: item.hasChildren,
          isCollapsed: item.isCollapsed,
          hiddenDescendantCount: item.hiddenDescendantCount,
          selected: selectedId === item.node.id,
          isMatch: matchIds.has(item.node.id),
          dimmed: hasSearch && !matchIds.has(item.node.id),
          canEdit,
          onSelect: setSelectedId,
          onToggleCollapse: handleToggleCollapse,
          onAddChild,
        },
      })),
    [
      layout.nodes,
      orientation,
      selectedId,
      matchIds,
      hasSearch,
      canEdit,
      handleToggleCollapse,
      onAddChild,
    ],
  );

  const edges: Edge[] = useMemo(
    () =>
      layout.edges.map((edge) => {
        const active =
          selectedId !== null &&
          (edge.source === selectedId || edge.target === selectedId);
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: "smoothstep",
          animated: active,
          style: {
            stroke: active ? "#59cbe8" : "rgba(89, 203, 232, 0.32)",
            strokeWidth: active ? 2.25 : 1.5,
          },
        };
      }),
    [layout.edges, selectedId],
  );

  const selectedUnit = selectedId ? byId.get(selectedId) ?? null : null;
  const selectedParent = selectedUnit?.parentId
    ? byId.get(selectedUnit.parentId) ?? null
    : null;
  const selectedChildren = selectedUnit
    ? childrenByParent.get(selectedUnit.id) ?? []
    : [];

  return (
    <div className="relative h-[68vh] min-h-[34rem] w-full overflow-hidden rounded-2xl border border-[#2885f1]/25 bg-[#09111b] shadow-[0_18px_50px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.04)]">
      {/* Subtle top-left PACE executive glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 -top-24 z-0 size-80 rounded-full bg-[#0047af]/20 blur-3xl"
      />

      {/* Floating glass command toolbar */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-border bg-[#0c1522]/90 p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-md">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              size={14}
            />
            <input
              aria-label="Search org chart"
              className="h-8 w-52 rounded-lg border border-transparent bg-white/[0.05] pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-[#59cbe8]/60 sm:w-64"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search unit, code, team…"
              type="search"
              value={search}
            />
          </div>
          {hasSearch && (
            <button
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[#fecd42]/40 bg-[#fecd42]/12 px-2 text-[11px] font-semibold text-[#fecd42] transition-colors hover:bg-[#fecd42]/20"
              onClick={() => {
                if (matchIds.size > 0) {
                  void fitView({
                    nodes: [...matchIds].map((id) => ({ id })),
                    duration: 350,
                    padding: 0.35,
                    maxZoom: 1.05,
                  });
                }
              }}
              type="button"
            >
              {matchIds.size} match{matchIds.size === 1 ? "" : "es"}
            </button>
          )}
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl border border-border bg-[#0c1522]/90 p-1 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-md">
          <button
            className={cn(
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
              orientation === "TB"
                ? "bg-[#2885f1] text-white"
                : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
            )}
            onClick={() => {
              setOrientation("TB");
              requestAnimationFrame(() => fitAll());
            }}
            title="Top-to-bottom layout"
            type="button"
          >
            <ArrowDownUp size={13} />
            Vertical
          </button>
          <button
            className={cn(
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
              orientation === "LR"
                ? "bg-[#2885f1] text-white"
                : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
            )}
            onClick={() => {
              setOrientation("LR");
              requestAnimationFrame(() => fitAll());
            }}
            title="Left-to-right layout"
            type="button"
          >
            <ArrowLeftRight size={13} />
            Horizontal
          </button>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
          <button
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
            onClick={expandAll}
            title="Expand all units"
            type="button"
          >
            <ChevronDown size={13} />
            Expand
          </button>
          <button
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
            onClick={collapseSubLevels}
            title="Collapse deeper departments"
            type="button"
          >
            <ChevronUp size={13} />
            Collapse
          </button>
          <button
            aria-label="Fit chart to view"
            className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
            onClick={fitAll}
            title="Fit view"
            type="button"
          >
            <Maximize2 size={13} />
          </button>
          <button
            aria-label="Toggle minimap"
            className={cn(
              "grid size-8 cursor-pointer place-items-center rounded-lg transition-colors",
              showMinimap
                ? "bg-[#2885f1]/20 text-[#59cbe8]"
                : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
            )}
            onClick={() => setShowMinimap((prev) => !prev)}
            title="Toggle minimap"
            type="button"
          >
            <MapIcon size={13} />
          </button>
        </div>
      </div>

      {/* Interactive React Flow Canvas */}
      <ReactFlow
        className="pace-flow"
        edges={edges}
        fitView
        fitViewOptions={{ padding: 0.14, minZoom: 0.52, maxZoom: 1.05 }}
        maxZoom={1.75}
        minZoom={0.28}
        nodes={nodes}
        nodesConnectable={false}
        nodesDraggable={false}
        nodeTypes={NODE_TYPES}
        onPaneClick={() => setSelectedId(null)}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          color="rgba(89, 203, 232, 0.13)"
          gap={26}
          size={1.2}
          variant={BackgroundVariant.Dots}
        />
        <Controls showInteractive={false} />
        {showMinimap && (
          <MiniMap
            nodeColor={(node) => {
              const kind = (node.data as OrgNodeData).unit.kind;
              return KIND_STYLES[kind].minimap;
            }}
            pannable
            zoomable
          />
        )}
      </ReactFlow>

      {/* Legend chip */}
      <div className="pointer-events-none absolute bottom-3 left-14 z-10 hidden items-center gap-3 rounded-lg border border-border bg-[#0c1522]/85 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur-md sm:flex">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-[#2885f1]" />
          Organization
        </span>
        {chartMode === "LOCATION" ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#59cbe8]" />
            Location
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-[#3b5877]" />
            Department
          </span>
        )}
      </div>

      {/* Slide-over detail inspector */}
      {selectedUnit && (
        <aside
          aria-label={`Details for ${selectedUnit.name}`}
          className="pace-fade-up absolute bottom-3 right-3 top-16 z-30 flex w-[min(92vw,21rem)] flex-col overflow-hidden rounded-xl border border-[#2885f1]/35 bg-[#0e1928]/96 shadow-[0_24px_60px_rgba(0,0,0,0.65)] backdrop-blur-xl"
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-[3px] w-full bg-gradient-to-r",
              KIND_STYLES[selectedUnit.kind].topBar,
            )}
          />
          <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Badge tone={KIND_STYLES[selectedUnit.kind].tone}>
                  {humanize(selectedUnit.kind)}
                </Badge>
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#abe3fe]">
                  {selectedUnit.code}
                </span>
              </div>
              <h3 className="mt-2 truncate font-display text-lg font-semibold text-white">
                {selectedUnit.name}
              </h3>
              {selectedParent && (
                <button
                  className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-[#59cbe8] hover:underline"
                  onClick={() => focusNode(selectedParent.id)}
                  type="button"
                >
                  ↑ {selectedParent.name}
                </button>
              )}
            </div>
            <button
              aria-label="Close inspector"
              className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
              onClick={() => setSelectedId(null)}
              type="button"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
            <div className="grid grid-cols-2 gap-2.5">
              <MiniMetric
                direct={selectedUnit.assetCount}
                icon={<Laptop size={13} />}
                label="Assets"
                total={selectedUnit.subtree.assetCount}
              />
              <MiniMetric
                direct={selectedUnit.personCount}
                icon={<Users size={13} />}
                label="People"
                total={selectedUnit.subtree.personCount}
              />
              <MiniMetric
                direct={selectedUnit.activeDeviceCount}
                icon={<ShieldCheck className="text-emerald-300" size={13} />}
                label="Active Wazuh"
                total={selectedUnit.subtree.activeDeviceCount}
                valueClass="text-emerald-300"
              />
              <MiniMetric
                direct={selectedUnit.offlineDeviceCount}
                icon={<Server className="text-rose-300" size={13} />}
                label="Offline"
                total={selectedUnit.subtree.offlineDeviceCount}
                valueClass={
                  selectedUnit.subtree.offlineDeviceCount > 0
                    ? "text-rose-300"
                    : undefined
                }
              />
            </div>

            {selectedUnit.supportTeam && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Support team
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {selectedUnit.supportTeam}
                </p>
              </div>
            )}

            {selectedUnit.description && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Description
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {selectedUnit.description}
                </p>
              </div>
            )}

            {selectedChildren.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Direct sub-units ({selectedChildren.length})
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedChildren.map((child) => (
                    <button
                      className="cursor-pointer rounded-md border border-border bg-white/[0.04] px-2 py-1 text-xs font-medium text-foreground transition-colors hover:border-[#59cbe8]/45 hover:text-[#6ce0ff]"
                      key={child.id}
                      onClick={() => {
                        if (collapsedIds.has(selectedUnit.id)) {
                          handleToggleCollapse(selectedUnit.id);
                        }
                        focusNode(child.id);
                      }}
                      type="button"
                    >
                      {child.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <Link
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "w-full justify-between",
              )}
              href={
                selectedUnit.kind === "LOCATION"
                  ? `/assets?locationId=${selectedUnit.id}`
                  : `/assets?orgUnitId=${selectedUnit.id}`
              }
            >
              <span>View unit assets</span>
              <ExternalLink size={13} />
            </Link>
          </div>

          {canEdit && (
            <div className="flex flex-wrap gap-2 border-t border-border bg-[#0b1320] p-3">
              <Button
                className="flex-1"
                onClick={() => onAddChild(selectedUnit.id)}
                size="sm"
                type="button"
              >
                <Plus size={14} />
                Add child
              </Button>
              <Button
                aria-label={`Edit ${selectedUnit.name}`}
                onClick={() => onEdit(selectedUnit)}
                size="sm"
                type="button"
                variant="outline"
              >
                <Pencil size={14} />
              </Button>
              <Button
                aria-label={`Delete ${selectedUnit.name}`}
                onClick={() => onDelete(selectedUnit)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2 className="text-rose-300" size={14} />
              </Button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}

function MiniMetric({
  label,
  icon,
  direct,
  total,
  valueClass,
}: {
  label: string;
  icon: React.ReactNode;
  direct: number;
  total: number;
  valueClass?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-white/[0.03] p-2.5">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <p
        className={cn(
          "mt-1 font-display text-xl font-semibold tabular-nums text-white",
          valueClass,
        )}
      >
        {total}
      </p>
      {total !== direct && (
        <p className="text-[10px] text-muted-foreground">{direct} direct</p>
      )}
    </div>
  );
}

export function OrgChartCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <OrgChartInner {...props} />
    </ReactFlowProvider>
  );
}
