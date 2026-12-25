"use client";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  type NodeChange,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Viewport,
} from "@xyflow/react";
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ListTree,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Scan,
  Search,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { OrgDetailDrawer } from "./org-detail-drawer";
import {
  analyzeOrgHierarchy,
  computeOrgChartLayout,
  computeReadableViewport,
  extractSubtree,
  findMatchingUnits,
  getAncestorIds,
  type OrgChartFilter,
  type OrgHierarchyTier,
  type OrgNodeSize,
  type OrgOrientation,
  resolveOrgTier,
} from "./org-layout";
import { OrgMobileTree } from "./org-mobile-tree";
import {
  OrganizationNode,
  OrgConnectorEdge,
  type OrgFlowEdge,
  type OrgFlowNode,
} from "./org-node";
import type { OrgTreeNode, OrgUnit } from "./types";

const NODE_TYPES = { organizationNode: OrganizationNode };
const EDGE_TYPES = { orgConnector: OrgConnectorEdge };

function useMediaMatches(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = useState(fallback);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const sync = () => setMatches(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export interface OrgChartCanvasProps {
  chartMode: OrgChartFilter;
  units: OrgUnit[];
  canEdit: boolean;
  initialSelectedId?: string | null;
  onInitialSelectedConsumed?: () => void;
  onSwitchTabAndSelect?: (mode: OrgChartFilter, unitId: string) => void;
  onViewMembers: (unit: OrgUnit) => void;
  onAddChild: (parentId: string) => void;
  onEdit: (unit: OrgUnit) => void;
  onDelete: (unit: OrgUnit) => void;
}

function OrgChartWorkspaceInner({
  chartMode,
  units,
  canEdit,
  initialSelectedId,
  onInitialSelectedConsumed,
  onSwitchTabAndSelect,
  onViewMembers,
  onAddChild,
  onEdit,
  onDelete,
}: OrgChartCanvasProps) {
  const reactFlow = useReactFlow();
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const initialViewportAppliedRef = useRef(false);
  const preSearchStateRef = useRef<{
    collapsedIds: Set<string>;
    viewport: Viewport;
  } | null>(null);

  const isDesktop = useMediaMatches("(min-width: 1024px)", true);
  const isMobile = useMediaMatches("(max-width: 767px)", false);
  const prefersWideMinimap = useMediaMatches("(min-width: 1280px)", true);

  const [orientation, setOrientation] = useState<OrgOrientation>("TB");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);
  const [focusedBranchId, setFocusedBranchId] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [mobileViewOverride, setMobileViewOverride] = useState<"tree" | "chart" | null>(null);
  const [minimapOverride, setMinimapOverride] = useState<boolean | null>(null);
  const [zoomPct, setZoomPct] = useState(92);
  const [measuredSizes, setMeasuredSizes] = useState<Map<string, OrgNodeSize>>(() => new Map());

  // Search state
  const [searchInput, setSearchInput] = useState("");
  const debouncedSearch = useDebouncedValue(searchInput, 180);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHighlightIdx, setSearchHighlightIdx] = useState(0);

  const viewMode: "tree" | "chart" = mobileViewOverride ?? (isMobile ? "tree" : "chart");
  const showMinimap = minimapOverride ?? prefersWideMinimap;

  const hierarchy = useMemo(
    () => analyzeOrgHierarchy(units, chartMode),
    [units, chartMode],
  );
  const fullTree = hierarchy.tree;
  const fullTierById = useMemo(() => {
    const map = new Map<string, OrgHierarchyTier>();
    const walk = (node: OrgTreeNode, depth: number) => {
      map.set(node.id, resolveOrgTier(node.kind, depth));
      for (const child of node.children) walk(child, depth + 1);
    };
    for (const root of fullTree) walk(root, 0);
    return map;
  }, [fullTree]);
  const activeTree = useMemo(
    () => extractSubtree(fullTree, focusedBranchId),
    [fullTree, focusedBranchId],
  );

  const byId = useMemo(
    () => new Map(units.map((unit) => [unit.id, unit])),
    [units],
  );

  const childrenByParent = useMemo(() => {
    const map = new Map<string, OrgUnit[]>();
    for (const unit of units) {
      if (!unit.parentId) continue;
      if (unit.kind !== "ORGANIZATION" && unit.kind !== chartMode) continue;
      const list = map.get(unit.parentId);
      if (list) list.push(unit);
      else map.set(unit.parentId, [unit]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    }
    return map;
  }, [units, chartMode]);

  // Search across ALL units (organizations, departments, locations, codes, teams).
  const searchResults = useMemo(
    () => findMatchingUnits(units, debouncedSearch),
    [units, debouncedSearch],
  );
  const matchIds = useMemo(
    () => new Set(searchResults.map((unit) => unit.id)),
    [searchResults],
  );
  const hasSearch = debouncedSearch.trim().length > 0;

  // Highlight path from root to selected node or search matches.
  const activePathIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedId) {
      for (const id of getAncestorIds(fullTree, selectedId)) set.add(id);
    }
    return set;
  }, [fullTree, selectedId]);

  const searchPathIds = useMemo(() => {
    const set = new Set<string>();
    if (!hasSearch) return set;
    for (const matchId of matchIds) {
      for (const id of getAncestorIds(fullTree, matchId)) set.add(id);
    }
    return set;
  }, [fullTree, hasSearch, matchIds]);

  const layout = useMemo(
    () => computeOrgChartLayout(activeTree, { orientation, collapsedIds, measuredSizes }),
    [activeTree, orientation, collapsedIds, measuredSizes],
  );

  const applyReadableViewport = useCallback(
    (targetLayout = layout, targetOrientation = orientation, duration = 0) => {
      const el = canvasWrapRef.current;
      if (!el) return;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width <= 0 || height <= 0) return;
      const vp = computeReadableViewport(targetLayout, width, height, targetOrientation);
      void reactFlow.setViewport(vp, { duration });
      setZoomPct(Math.round(vp.zoom * 100));
    },
    [layout, orientation, reactFlow],
  );

  // Measure actual rendered React Flow node boxes once and feed deltas > 2px back safely.
  const handleNodesChange = useCallback((changes: NodeChange<OrgFlowNode>[]) => {
    let updated: Map<string, OrgNodeSize> | null = null;
    for (const change of changes) {
      if (change.type !== "dimensions" || !change.dimensions) continue;
      const w = Math.round(change.dimensions.width);
      const h = Math.round(change.dimensions.height);
      if (w < 100 || h < 40) continue;
      const current = measuredSizes.get(change.id);
      if (!current || Math.abs(current.width - w) > 2 || Math.abs(current.height - h) > 2) {
        if (!updated) updated = new Map(measuredSizes);
        updated.set(change.id, { width: w, height: h });
      }
    }
    if (updated) {
      setMeasuredSizes(updated);
    }
  }, [measuredSizes]);

  // Apply readable 85–100% initial viewport once container has real dimensions.
  useEffect(() => {
    if (viewMode !== "chart") {
      initialViewportAppliedRef.current = false;
      return;
    }
    const el = canvasWrapRef.current;
    if (!el) return;

    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (!initialViewportAppliedRef.current && el.clientWidth > 0 && el.clientHeight > 0 && layout.nodes.length > 0) {
        initialViewportAppliedRef.current = true;
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => applyReadableViewport(layout, orientation, 0));
      }
    });
    ro.observe(el);

    if (!initialViewportAppliedRef.current && el.clientWidth > 0 && el.clientHeight > 0 && layout.nodes.length > 0) {
      initialViewportAppliedRef.current = true;
      rafId = requestAnimationFrame(() => applyReadableViewport(layout, orientation, 0));
    }
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [viewMode, layout, orientation, applyReadableViewport]);

  // Center on a specific node ID at a readable zoom (expands ancestors first).
  const focusOnUnit = useCallback(
    (unitId: string, opts?: { rememberPreSearch?: boolean }) => {
      const targetUnit = byId.get(unitId);
      if (!targetUnit) return;

      // Cross-tab redirect when selecting a Location from Departments (or vice versa).
      if (
        targetUnit.kind !== "ORGANIZATION" &&
        targetUnit.kind !== chartMode &&
        onSwitchTabAndSelect
      ) {
        onSwitchTabAndSelect(targetUnit.kind, unitId);
        return;
      }

      if (opts?.rememberPreSearch && !preSearchStateRef.current) {
        preSearchStateRef.current = {
          collapsedIds: new Set(collapsedIds),
          viewport: reactFlow.getViewport(),
        };
      }

      const ancestors = getAncestorIds(fullTree, unitId);
      const nextCollapsed = new Set(collapsedIds);
      for (const id of ancestors) {
        if (id !== unitId) nextCollapsed.delete(id);
      }
      setCollapsedIds(nextCollapsed);
      setSelectedId(unitId);
      setSearchOpen(false);

      // Compute the target position directly from the layout engine so centering works immediately.
      const nextTree = extractSubtree(fullTree, focusedBranchId && ancestors.includes(focusedBranchId) ? focusedBranchId : null);
      if (focusedBranchId && !ancestors.includes(focusedBranchId)) {
        setFocusedBranchId(null);
      }
      const nextLayout = computeOrgChartLayout(nextTree, {
        orientation,
        collapsedIds: nextCollapsed,
        measuredSizes,
      });
      const positioned = nextLayout.nodes.find((n) => n.node.id === unitId);
      if (positioned && canvasWrapRef.current) {
        const zoom = Math.max(0.88, Math.min(1, reactFlow.getZoom() < 0.85 ? 0.95 : reactFlow.getZoom()));
        const cx = positioned.x + positioned.width / 2;
        const cy = positioned.y + positioned.height / 2;
        const vw = canvasWrapRef.current.clientWidth;
        const vh = canvasWrapRef.current.clientHeight;
        void reactFlow.setViewport(
          { x: vw / 2 - cx * zoom, y: vh / 2 - cy * zoom, zoom },
          { duration: 300 },
        );
        setZoomPct(Math.round(zoom * 100));
      }
    },
    [
      byId,
      chartMode,
      onSwitchTabAndSelect,
      collapsedIds,
      reactFlow,
      fullTree,
      focusedBranchId,
      orientation,
      measuredSizes,
    ],
  );

  // Handle cross-tab jump selection cleanly.
  const consumedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSelectedId || consumedRef.current === initialSelectedId) return;
    consumedRef.current = initialSelectedId;
    requestAnimationFrame(() => {
      focusOnUnit(initialSelectedId);
      onInitialSelectedConsumed?.();
    });
  }, [initialSelectedId, focusOnUnit, onInitialSelectedConsumed]);

  // Close search dropdown on outside click and Escape exits fullscreen/drawer.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!searchContainerRef.current?.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (searchOpen) setSearchOpen(false);
      else if (selectedId) setSelectedId(null);
      else if (fullscreen) setFullscreen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [searchOpen, selectedId, fullscreen]);

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchInput("");
    setSearchOpen(false);
    setSearchHighlightIdx(0);
    if (preSearchStateRef.current) {
      const { collapsedIds: savedCollapsed, viewport: savedViewport } = preSearchStateRef.current;
      preSearchStateRef.current = null;
      setCollapsedIds(savedCollapsed);
      void reactFlow.setViewport(savedViewport, { duration: 260 });
      setZoomPct(Math.round(savedViewport.zoom * 100));
    }
  }, [reactFlow]);

  const handleOrientationChange = useCallback(
    (next: OrgOrientation) => {
      setOrientation(next);
      const nextLayout = computeOrgChartLayout(activeTree, {
        orientation: next,
        collapsedIds,
        measuredSizes,
      });
      requestAnimationFrame(() => applyReadableViewport(nextLayout, next, 260));
    },
    [activeTree, collapsedIds, measuredSizes, applyReadableViewport],
  );

  const handleFocusBranch = useCallback(
    (branchId: string | null) => {
      setFocusedBranchId(branchId);
      if (branchId) {
        setSearchInput("");
        setSearchOpen(false);
        preSearchStateRef.current = null;
      }
      const nextCollapsed = new Set(collapsedIds);
      if (branchId) nextCollapsed.delete(branchId);
      setCollapsedIds(nextCollapsed);
      const nextTree = extractSubtree(fullTree, branchId);
      const nextLayout = computeOrgChartLayout(nextTree, {
        orientation,
        collapsedIds: nextCollapsed,
        measuredSizes,
      });
      requestAnimationFrame(() => applyReadableViewport(nextLayout, orientation, 280));
    },
    [collapsedIds, fullTree, orientation, measuredSizes, applyReadableViewport],
  );

  const handleExpandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const handleCollapseAll = useCallback(() => {
    const ids = new Set<string>();
    const walk = (node: OrgTreeNode, depth: number) => {
      if (depth >= 1 && node.children.length > 0) ids.add(node.id);
      for (const child of node.children) walk(child, depth + 1);
    };
    for (const root of activeTree) walk(root, 0);
    setCollapsedIds(ids);
  }, [activeTree]);

  const handleFitView = useCallback(() => {
    void reactFlow.fitView({ padding: 0.14, minZoom: 0.2, maxZoom: 1.15, duration: 300 });
  }, [reactFlow]);

  const handleResetView = useCallback(() => {
    applyReadableViewport(layout, orientation, 280);
  }, [applyReadableViewport, layout, orientation]);

  const nodes: OrgFlowNode[] = useMemo(
    () =>
      layout.nodes.map((item) => {
        const isMatch = matchIds.has(item.node.id);
        const isSelected = selectedId === item.node.id;
        const isOnActivePath = activePathIds.has(item.node.id);
        const isOnSearchPath = searchPathIds.has(item.node.id);
        const dimmed =
          (hasSearch && !isMatch && !isOnSearchPath) ||
          (!hasSearch && !focusedBranchId && selectedId !== null && !isOnActivePath && item.node.parentId !== selectedId);

        return {
          id: item.node.id,
          type: "organizationNode",
          position: { x: item.x, y: item.y },
          width: item.width,
          height: item.height,
          draggable: false,
          selectable: false,
          data: {
            unit: item.node,
            tier: fullTierById.get(item.node.id) ?? item.tier,
            orientation,
            hasChildren: item.hasChildren,
            directChildCount: item.directChildCount,
            isCollapsed: item.isCollapsed,
            hiddenDescendantCount: item.hiddenDescendantCount,
            selected: isSelected,
            isMatch,
            isOnActivePath: isOnActivePath || isOnSearchPath,
            dimmed,
            canEdit,
            onSelect: setSelectedId,
            onToggleCollapse: handleToggleCollapse,
            onAddChild,
          },
        };
      }),
    [
      layout.nodes,
      orientation,
      matchIds,
      selectedId,
      activePathIds,
      searchPathIds,
      hasSearch,
      focusedBranchId,
      fullTierById,
      canEdit,
      handleToggleCollapse,
      onAddChild,
    ],
  );

  const edges: OrgFlowEdge[] = useMemo(
    () =>
      layout.edges.map((edge) => {
        const onSelectedPath =
          selectedId !== null &&
          ((activePathIds.has(edge.source) && activePathIds.has(edge.target)) ||
            edge.source === selectedId);
        const onSearchPath =
          hasSearch &&
          searchPathIds.has(edge.source) &&
          searchPathIds.has(edge.target);
        const dimmed =
          (hasSearch && !onSearchPath) ||
          (!hasSearch && !focusedBranchId && selectedId !== null && !onSelectedPath);

        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle,
          targetHandle: edge.targetHandle,
          type: "orgConnector",
          data: {
            kind: edge.kind,
            busCoord: edge.busCoord,
            waypoints: edge.waypoints,
            active: onSelectedPath,
            isSearchPath: onSearchPath,
            dimmed,
          },
        };
      }),
    [layout.edges, selectedId, activePathIds, hasSearch, focusedBranchId, searchPathIds],
  );

  const selectedUnit = selectedId ? byId.get(selectedId) ?? null : null;
  const selectedParent = selectedUnit?.parentId
    ? byId.get(selectedUnit.parentId) ?? null
    : null;
  const selectedChildren = selectedUnit
    ? childrenByParent.get(selectedUnit.id) ?? []
    : [];
  const selectedPathUnits = useMemo(() => {
    if (!selectedUnit) return [];
    const chain: OrgUnit[] = [];
    const seen = new Set<string>();
    let cur: OrgUnit | undefined = selectedUnit;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [selectedUnit, byId]);

  const focusBreadcrumbUnits = useMemo(() => {
    if (!focusedBranchId) return [];
    return getAncestorIds(fullTree, focusedBranchId)
      .map((id) => byId.get(id))
      .filter((u): u is OrgUnit => Boolean(u));
  }, [focusedBranchId, fullTree, byId]);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden border border-[var(--org-border-subtle)] bg-[var(--org-canvas-bg)] shadow-[0_14px_40px_rgba(0,0,0,0.38)]",
        fullscreen
          ? "fixed inset-0 z-50 h-dvh w-dvw rounded-none border-0"
          : "h-[calc(100dvh-19.5rem)] min-h-[26rem] w-full rounded-xl md:h-[calc(100dvh-18.5rem)] xl:h-[calc(100dvh-21.75rem)]",
      )}
    >
      {/* Docked Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--org-border-subtle)] bg-[#0c1522] px-3 py-2">
        {/* Search combobox */}
        <div className="relative min-w-0 flex-1 sm:max-w-xs" ref={searchContainerRef}>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            size={14}
          />
          <input
            aria-activedescendant={
              searchOpen && searchResults[searchHighlightIdx]
                ? `org-search-opt-${searchResults[searchHighlightIdx].id}`
                : undefined
            }
            aria-autocomplete="list"
            aria-controls="org-search-listbox"
            aria-expanded={searchOpen && searchInput.trim().length > 0}
            aria-label="Search organization"
            className="h-9 min-h-9 w-full rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] pl-8 pr-8 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus-visible:border-[#59cbe8] focus-visible:ring-2 focus-visible:ring-[#59cbe8]/25"
            onChange={(event) => {
              setSearchInput(event.target.value);
              setSearchOpen(true);
              setSearchHighlightIdx(0);
            }}
            onFocus={() => {
              if (searchInput.trim().length > 0) setSearchOpen(true);
            }}
            onKeyDown={(event) => {
              if (!searchOpen || searchResults.length === 0) return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSearchHighlightIdx((i) => Math.min(i + 1, searchResults.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSearchHighlightIdx((i) => Math.max(i - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                const hit = searchResults[searchHighlightIdx];
                if (hit) focusOnUnit(hit.id, { rememberPreSearch: true });
              }
            }}
            placeholder="Search department, code, location…"
            role="combobox"
            type="search"
            value={searchInput}
          />
          {searchInput && (
            <button
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
              onClick={handleClearSearch}
              type="button"
            >
              <X size={13} />
            </button>
          )}

          {searchOpen && searchInput.trim().length > 0 && (
            <div
              className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 max-h-64 overflow-y-auto rounded-lg border border-[var(--org-border-strong)] bg-[#0f1a2a] p-1 shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
              id="org-search-listbox"
              role="listbox"
            >
              {searchResults.length === 0 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground">No matching units found.</p>
              ) : (
                searchResults.slice(0, 12).map((unit, idx) => {
                  const otherTab = unit.kind !== "ORGANIZATION" && unit.kind !== chartMode;
                  return (
                    <button
                      aria-selected={idx === searchHighlightIdx}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                        idx === searchHighlightIdx
                          ? "bg-[#2885f1]/20 text-white"
                          : "text-foreground hover:bg-white/[0.05]",
                      )}
                      id={`org-search-opt-${unit.id}`}
                      key={unit.id}
                      onClick={() => focusOnUnit(unit.id, { rememberPreSearch: true })}
                      role="option"
                      type="button"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{unit.name}</span>
                        <span className="block truncate text-[10.5px] text-muted-foreground">
                          {unit.code}
                          {unit.supportTeam ? ` · ${unit.supportTeam}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                        {otherTab ? `${unit.kind === "LOCATION" ? "Loc" : "Dept"} ↗` : unit.kind.slice(0, 4)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Right Toolbar Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Mobile Tree vs Chart switcher */}
          <div className="inline-flex rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] p-0.5 md:hidden">
            <button
              aria-pressed={viewMode === "tree"}
              className={cn(
                "inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium",
                viewMode === "tree" ? "bg-[#2885f1] text-white" : "text-muted-foreground",
              )}
              onClick={() => setMobileViewOverride("tree")}
              type="button"
            >
              <ListTree size={13} />
              Tree
            </button>
            <button
              aria-pressed={viewMode === "chart"}
              className={cn(
                "inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium",
                viewMode === "chart" ? "bg-[#2885f1] text-white" : "text-muted-foreground",
              )}
              onClick={() => setMobileViewOverride("chart")}
              type="button"
            >
              <Network size={13} />
              Chart
            </button>
          </div>

          {viewMode === "chart" && (
            <>
              <div className="inline-flex rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] p-0.5">
                <button
                  aria-pressed={orientation === "TB"}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors",
                    orientation === "TB"
                      ? "bg-[#2885f1] text-white"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => handleOrientationChange("TB")}
                  title="Top-to-bottom layout"
                  type="button"
                >
                  <ArrowDownUp size={13} />
                  <span className="hidden sm:inline">Vertical</span>
                </button>
                <button
                  aria-pressed={orientation === "LR"}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors",
                    orientation === "LR"
                      ? "bg-[#2885f1] text-white"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => handleOrientationChange("LR")}
                  title="Left-to-right layout"
                  type="button"
                >
                  <ArrowLeftRight size={13} />
                  <span className="hidden sm:inline">Horizontal</span>
                </button>
              </div>

              <button
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#59cbe8]/40 hover:text-foreground"
                onClick={handleExpandAll}
                title="Expand all branches"
                type="button"
              >
                <ChevronDown size={13} />
                <span className="hidden lg:inline">Expand all</span>
              </button>
              <button
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#59cbe8]/40 hover:text-foreground"
                onClick={handleCollapseAll}
                title="Collapse deeper branches"
                type="button"
              >
                <ChevronUp size={13} />
                <span className="hidden lg:inline">Collapse</span>
              </button>
            </>
          )}

          <button
            aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="grid size-9 cursor-pointer place-items-center rounded-lg border border-[var(--org-border-subtle)] bg-[#08101a] text-muted-foreground transition-colors hover:border-[#59cbe8]/40 hover:text-foreground"
            onClick={() => setFullscreen((prev) => !prev)}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen focus mode"}
            type="button"
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* Data Integrity Warning (only if invalid links/cycles exist) */}
      {hierarchy.issues.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 border-b border-amber-400/25 bg-amber-400/10 px-4 py-2 text-xs text-amber-200"
          role="alert"
        >
          <AlertTriangle className="shrink-0 text-[#ffc942]" size={14} />
          <span>
            {hierarchy.issues.length} hierarchy issue{hierarchy.issues.length === 1 ? "" : "s"} detected:{" "}
            {hierarchy.issues
              .slice(0, 3)
              .map((issue) => `${issue.unitName} (${issue.kind === "CYCLE" ? "cycle" : "missing parent"})`)
              .join(", ")}
            {hierarchy.issues.length > 3 ? ` +${hierarchy.issues.length - 3} more` : ""}. Shown safely at root level.
          </span>
        </div>
      )}

      {/* Focus Branch Breadcrumb Bar */}
      {viewMode === "chart" && focusedBranchId && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--org-border-subtle)] bg-[#0b1625] px-4 py-2 text-xs">
          <Crosshair className="shrink-0 text-[#59cbe8]" size={13} />
          <button
            className="cursor-pointer font-medium text-[#59cbe8] hover:underline"
            onClick={() => handleFocusBranch(null)}
            type="button"
          >
            All Organization
          </button>
          {focusBreadcrumbUnits.map((unit) => {
            const isCurrent = unit.id === focusedBranchId;
            return (
              <span className="inline-flex items-center gap-1.5" key={unit.id}>
                <span className="text-muted-foreground/50">/</span>
                <button
                  className={cn(
                    "cursor-pointer truncate max-w-44",
                    isCurrent ? "font-semibold text-white" : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => handleFocusBranch(unit.id)}
                  type="button"
                >
                  {unit.name}
                </button>
              </span>
            );
          })}
          <Button
            className="ml-auto h-7 px-2.5 text-xs"
            onClick={() => handleFocusBranch(null)}
            size="sm"
            type="button"
            variant="outline"
          >
            Show full organization
          </Button>
        </div>
      )}

      {/* Workspace Body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {viewMode === "tree" ? (
          <div className="min-w-0 flex-1 overflow-y-auto">
            <OrgMobileTree
              byId={byId}
              focusedBranchId={focusedBranchId}
              fullTree={fullTree}
              hasSearch={hasSearch}
              matchIds={matchIds}
              onFocusBranch={handleFocusBranch}
              onSelect={setSelectedId}
              selectedId={selectedId}
              tree={activeTree}
            />
          </div>
        ) : (
          <div className="relative min-w-0 flex-1 overflow-hidden" ref={canvasWrapRef}>
            <ReactFlow
              className="pace-flow"
              edges={edges}
              edgeTypes={EDGE_TYPES}
              maxZoom={1.75}
              minZoom={0.2}
              nodes={nodes}
              nodesConnectable={false}
              nodesDraggable={false}
              nodeTypes={NODE_TYPES}
              onInit={(instance) => {
                const el = canvasWrapRef.current;
                if (!el || el.clientWidth <= 0 || el.clientHeight <= 0 || layout.nodes.length === 0) return;
                initialViewportAppliedRef.current = true;
                const vp = computeReadableViewport(layout, el.clientWidth, el.clientHeight, orientation);
                void instance.setViewport(vp, { duration: 0 });
                setZoomPct(Math.round(vp.zoom * 100));
              }}
              onMove={(_event, viewport) => setZoomPct(Math.round(viewport.zoom * 100))}
              onNodesChange={handleNodesChange}
              onPaneClick={() => setSelectedId(null)}
              panOnScroll
              proOptions={{ hideAttribution: true }}
              zoomOnPinch
              zoomOnScroll
            >
              <Background
                color="var(--org-canvas-dot)"
                gap={24}
                size={1.25}
                variant={BackgroundVariant.Dots}
              />
              {showMinimap && (
                <MiniMap
                  nodeColor={(node) => {
                    const tier = (node.data as { tier?: string }).tier;
                    if (tier === "ROOT") return "#0047af";
                    if (tier === "DIVISION") return "#2885f1";
                    return "#3b5877";
                  }}
                  pannable
                  zoomable
                />
              )}
            </ReactFlow>

            {/* Bottom-Left Zoom & View Controls */}
            <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex items-center gap-0.5 rounded-lg border border-[var(--org-border-subtle)] bg-[#0c1522]/95 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.42)] backdrop-blur-sm">
              <button
                aria-label="Zoom out"
                className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                onClick={() => void reactFlow.zoomOut({ duration: 180 })}
                title="Zoom out"
                type="button"
              >
                <Minus size={14} />
              </button>
              <span
                aria-label={`Zoom ${zoomPct}%`}
                className="w-12 text-center font-display text-xs font-semibold tabular-nums text-foreground"
              >
                {zoomPct}%
              </span>
              <button
                aria-label="Zoom in"
                className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                onClick={() => void reactFlow.zoomIn({ duration: 180 })}
                title="Zoom in"
                type="button"
              >
                <Plus size={14} />
              </button>
              <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--org-border-subtle)]" />
              <button
                aria-label="Fit view"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                onClick={handleFitView}
                title="Fit full chart in view"
                type="button"
              >
                <Scan size={13} />
                <span className="hidden sm:inline">Fit</span>
              </button>
              <button
                aria-label="Reset view"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground"
                onClick={handleResetView}
                title="Reset to readable zoom"
                type="button"
              >
                <RotateCcw size={13} />
                <span className="hidden sm:inline">Reset</span>
              </button>
              <button
                aria-label="Toggle minimap"
                aria-pressed={showMinimap}
                className={cn(
                  "grid size-8 cursor-pointer place-items-center rounded-md transition-colors",
                  showMinimap
                    ? "bg-[#2885f1]/20 text-[#59cbe8]"
                    : "text-muted-foreground hover:bg-white/[0.06] hover:text-foreground",
                )}
                onClick={() => setMinimapOverride((prev) => !(prev ?? prefersWideMinimap))}
                title="Toggle minimap"
                type="button"
              >
                <MapIcon size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Contextual Detail Drawer (Desktop Right Panel) */}
        {selectedUnit && isDesktop && viewMode === "chart" && (
          <OrgDetailDrawer
            canEdit={canEdit}
            childrenUnits={selectedChildren}
            isFocusedBranch={focusedBranchId === selectedUnit.id}
            onAddChild={onAddChild}
            onClose={() => setSelectedId(null)}
            onDelete={onDelete}
            onEdit={onEdit}
            onFocusBranch={handleFocusBranch}
            onSelectUnit={(id) => focusOnUnit(id)}
            onViewMembers={onViewMembers}
            parent={selectedParent}
            pathUnits={selectedPathUnits}
            tier={fullTierById.get(selectedUnit.id)}
            unit={selectedUnit}
            variant="desktop"
          />
        )}
      </div>

      {/* Contextual Detail Bottom Sheet (Mobile & Tablet) */}
      {selectedUnit && (!isDesktop || viewMode === "tree") && (
        <OrgDetailDrawer
          canEdit={canEdit}
          childrenUnits={selectedChildren}
          isFocusedBranch={focusedBranchId === selectedUnit.id}
          onAddChild={onAddChild}
          onClose={() => setSelectedId(null)}
          onDelete={onDelete}
          onEdit={onEdit}
          onFocusBranch={handleFocusBranch}
          onSelectUnit={(id) => focusOnUnit(id)}
          onViewMembers={onViewMembers}
          parent={selectedParent}
          pathUnits={selectedPathUnits}
          tier={fullTierById.get(selectedUnit.id)}
          unit={selectedUnit}
          variant="sheet"
        />
      )}
    </div>
  );
}

export function OrgChartCanvas(props: OrgChartCanvasProps) {
  return (
    <ReactFlowProvider>
      <OrgChartWorkspaceInner {...props} />
    </ReactFlowProvider>
  );
}
