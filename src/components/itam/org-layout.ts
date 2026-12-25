import type { OrgTreeNode, OrgUnit } from "./types";

export const ORG_NODE_WIDTH = 244;
export const ORG_NODE_MIN_HEIGHT = 92;
export const ORG_NODE_HEIGHT = 96;

export const ORG_RANK_GAP_TB = 64;
export const ORG_SIBLING_GAP_TB = 28;
export const ORG_SUBTREE_GAP_TB = 44;

export const ORG_RANK_GAP_LR = 80;
export const ORG_SIBLING_GAP_LR = 22;
export const ORG_SUBTREE_GAP_LR = 36;

export const SPINE_CHANNEL_WIDTH = 56;
export const SPINE_ROW_GAP = 16;
export const SPINE_LEAF_THRESHOLD = 7;

export type OrgOrientation = "TB" | "LR";
export type OrgChartFilter = "DEPARTMENT" | "LOCATION";
export type OrgHierarchyTier = "ROOT" | "DIVISION" | "DEPARTMENT" | "TEAM";
export type OrgEdgeKind = "TB" | "LR" | "SPINE_LEFT" | "SPINE_RIGHT";

export interface OrgNodeSize {
  width: number;
  height: number;
}

export interface OrgWaypoint {
  x: number;
  y: number;
}

export interface OrgRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OrgIntegrityIssue {
  unitId: string;
  unitName: string;
  unitCode: string;
  kind: "MISSING_PARENT" | "CYCLE";
}

export interface OrgHierarchyAnalysis {
  tree: OrgTreeNode[];
  issues: OrgIntegrityIssue[];
}

export interface PositionedOrgNode {
  node: OrgTreeNode;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  tier: OrgHierarchyTier;
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
  directChildCount: number;
  spineSide?: "left" | "right";
}

export interface OrgChartEdge {
  id: string;
  source: string;
  target: string;
  kind: OrgEdgeKind;
  sourceHandle: "top" | "bottom" | "left" | "right";
  targetHandle: "top" | "bottom" | "left" | "right";
  busCoord: number;
  waypoints: OrgWaypoint[];
}

export interface OrgChartLayout {
  nodes: PositionedOrgNode[];
  edges: OrgChartEdge[];
  hiddenDescendantCounts: Map<string, number>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

export interface OrgLayoutOptions {
  orientation: OrgOrientation;
  collapsedIds: ReadonlySet<string>;
  measuredSizes?: ReadonlyMap<string, OrgNodeSize>;
}

export interface OrgViewport {
  x: number;
  y: number;
  zoom: number;
}

function compareUnits(a: OrgTreeNode, b: OrgTreeNode): number {
  if (a.kind !== b.kind) {
    if (a.kind === "ORGANIZATION") return -1;
    if (b.kind === "ORGANIZATION") return 1;
  }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

function sortTree(nodes: OrgTreeNode[]): void {
  nodes.sort(compareUnits);
  for (const node of nodes) {
    if (node.children.length > 0) sortTree(node.children);
  }
}

export function resolveOrgTier(kind: OrgUnit["kind"], depth: number): OrgHierarchyTier {
  if (kind === "ORGANIZATION" || depth === 0) return "ROOT";
  if (depth === 1) return "DIVISION";
  if (depth === 2) return "DEPARTMENT";
  return "TEAM";
}

export function hasDistinctCode(unit: Pick<OrgUnit, "code" | "name">): boolean {
  const code = unit.code.trim();
  const name = unit.name.trim();
  return code.length > 0 && code.toLowerCase() !== name.toLowerCase();
}

export function hasVisibleMetrics(node: OrgTreeNode): boolean {
  return (
    node.children.length > 0 ||
    node.subtree.personCount > 0 ||
    node.subtree.assetCount > 0 ||
    node.subtree.offlineDeviceCount > 0
  );
}

/**
 * Estimates node card dimensions before React Flow measures real DOM boxes.
 * Adapts height for 2-line Vietnamese names and progressive-disclosure metrics.
 */
export function estimateOrgNodeSize(node: OrgTreeNode, depth: number): OrgNodeSize {
  const tier = resolveOrgTier(node.kind, depth);
  const nameLen = node.name.trim().length;
  const wrapsTwoLines = nameLen > (tier === "DIVISION" ? 20 : 22);
  const distinctCode = hasDistinctCode(node);
  const showFooter = hasVisibleMetrics(node);

  let height = tier === "TEAM" ? 68 : 74;
  if (wrapsTwoLines) height += 18;
  if (distinctCode) height += 8;
  if (showFooter) height += 24;

  return {
    width: ORG_NODE_WIDTH,
    height: Math.max(ORG_NODE_MIN_HEIGHT, height),
  };
}

/**
 * Analyzes organization integrity (missing parents and cycles) and builds a
 * safe filtered hierarchy containing only `ORGANIZATION` + the chosen kind.
 * Descendants of hidden intermediate units attach cleanly to their nearest
 * visible ancestor without mutating database records.
 */
export function analyzeOrgHierarchy(
  units: readonly OrgUnit[],
  filter: OrgChartFilter,
): OrgHierarchyAnalysis {
  const allById = new Map(units.map((unit) => [unit.id, unit]));
  const issues: OrgIntegrityIssue[] = [];
  const seenIssueKeys = new Set<string>();

  const recordIssue = (unit: OrgUnit, kind: OrgIntegrityIssue["kind"]) => {
    const key = `${kind}:${unit.id}`;
    if (seenIssueKeys.has(key)) return;
    seenIssueKeys.add(key);
    issues.push({ unitId: unit.id, unitName: unit.name, unitCode: unit.code, kind });
  };

  // Detect integrity issues across the full dataset first.
  const cycleNodeIds = new Set<string>();
  for (const unit of units) {
    if (unit.parentId && !allById.has(unit.parentId)) {
      recordIssue(unit, "MISSING_PARENT");
      continue;
    }
    if (!unit.parentId) continue;

    const visited = new Set<string>([unit.id]);
    const path: string[] = [unit.id];
    let currentId: string | null = unit.parentId;
    while (currentId) {
      if (visited.has(currentId)) {
        const cycleStart = path.indexOf(currentId);
        const members = cycleStart >= 0 ? path.slice(cycleStart) : [unit.id];
        for (const id of members) cycleNodeIds.add(id);
        break;
      }
      const nextUnit = allById.get(currentId);
      if (!nextUnit) break;
      visited.add(currentId);
      path.push(currentId);
      currentId = nextUnit.parentId;
    }
  }

  for (const id of cycleNodeIds) {
    const unit = allById.get(id);
    if (unit) recordIssue(unit, "CYCLE");
  }

  const kept = new Map<string, OrgTreeNode>();
  for (const unit of units) {
    if (unit.kind === "ORGANIZATION" || unit.kind === filter) {
      kept.set(unit.id, { ...unit, children: [] });
    }
  }

  const roots: OrgTreeNode[] = [];
  for (const node of kept.values()) {
    if (cycleNodeIds.has(node.id)) {
      roots.push(node);
      continue;
    }
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    let attachedParent: OrgTreeNode | undefined;

    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      if (cycleNodeIds.has(parentId)) break;
      const candidate = kept.get(parentId);
      if (candidate) {
        attachedParent = candidate;
        break;
      }
      parentId = allById.get(parentId)?.parentId ?? null;
    }

    if (attachedParent) {
      attachedParent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  sortTree(roots);
  return { tree: roots, issues };
}

export function buildFilteredOrgTree(
  units: readonly OrgUnit[],
  filter: OrgChartFilter,
): OrgTreeNode[] {
  return analyzeOrgHierarchy(units, filter).tree;
}

function countAllDescendants(node: OrgTreeNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countAllDescendants(child);
  }
  return count;
}

function buildSpineLayout(
  leaves: readonly OrgTreeNode[],
  leafSizes: ReadonlyMap<string, OrgNodeSize>,
) {
  const left: OrgTreeNode[] = [];
  const right: OrgTreeNode[] = [];
  leaves.forEach((leaf, index) => {
    if (index % 2 === 0) left.push(leaf);
    else right.push(leaf);
  });

  const leftMaxW = left.reduce((m, n) => Math.max(m, leafSizes.get(n.id)!.width), 0);
  const rightMaxW = right.reduce((m, n) => Math.max(m, leafSizes.get(n.id)!.width), 0);
  const rowCount = Math.max(left.length, right.length);

  const rowHeights: number[] = [];
  let totalHeight = 0;
  for (let r = 0; r < rowCount; r += 1) {
    const lh = left[r] ? leafSizes.get(left[r].id)!.height : 0;
    const rh = right[r] ? leafSizes.get(right[r].id)!.height : 0;
    const rowH = Math.max(lh, rh);
    rowHeights.push(rowH);
    totalHeight += rowH;
  }
  if (rowCount > 1) totalHeight += SPINE_ROW_GAP * (rowCount - 1);

  const totalWidth = leftMaxW + SPINE_CHANNEL_WIDTH + rightMaxW;
  return { left, right, leftMaxW, rightMaxW, rowHeights, totalWidth, totalHeight };
}

/**
 * Pure deterministic, measured-dimension hierarchical layout engine.
 *
 * Guarantees:
 * - Zero node-node overlaps across TB, LR, and 2-column central vertical spine groups.
 * - Consistent depth rank alignment with shared bus coordinates strictly inside
 *   empty inter-rank channels (zero connector-body intersections).
 * - Parents centered directly over the midpoint of their direct child group.
 * - Cycle-safe traversal and stable node IDs.
 */
export function computeOrgChartLayout(
  tree: readonly OrgTreeNode[],
  options: OrgLayoutOptions,
): OrgChartLayout {
  const { orientation, collapsedIds, measuredSizes } = options;
  const nodes: PositionedOrgNode[] = [];
  const edges: OrgChartEdge[] = [];
  const hiddenDescendantCounts = new Map<string, number>();

  if (tree.length === 0) {
    return {
      nodes,
      edges,
      hiddenDescendantCounts,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    };
  }

  const sizes = new Map<string, OrgNodeSize>();
  const rankMaxMain = new Map<number, number>();
  const activeVisited = new Set<string>();

  const isExpandedBranch = (node: OrgTreeNode): boolean =>
    !collapsedIds.has(node.id) && node.children.length > 0;

  const usesSpine = (node: OrgTreeNode): boolean =>
    orientation === "TB" &&
    isExpandedBranch(node) &&
    node.children.length >= SPINE_LEAF_THRESHOLD &&
    node.children.every((child) => !isExpandedBranch(child));

  // Pass 1: resolve node sizes and max main-axis size per standard rank depth.
  function measureTree(node: OrgTreeNode, depth: number, inSpine: boolean): void {
    if (activeVisited.has(node.id)) return;
    activeVisited.add(node.id);

    const measured = measuredSizes?.get(node.id);
    const size =
      measured && measured.width > 0 && measured.height > 0
        ? { width: measured.width, height: measured.height }
        : estimateOrgNodeSize(node, depth);
    sizes.set(node.id, size);

    if (!inSpine) {
      const mainSize = orientation === "TB" ? size.height : size.width;
      rankMaxMain.set(depth, Math.max(rankMaxMain.get(depth) ?? 0, mainSize));
    }

    if (isExpandedBranch(node)) {
      const spineChildren = usesSpine(node);
      for (const child of node.children) {
        measureTree(child, depth + 1, spineChildren);
      }
    }
  }

  for (const root of tree) {
    measureTree(root, 0, false);
  }

  // Compute exact rank start coordinates so every standard node at depth `d`
  // shares a consistent baseline and bus lines travel inside open inter-rank gaps.
  const rankGap = orientation === "TB" ? ORG_RANK_GAP_TB : ORG_RANK_GAP_LR;
  const siblingGap = orientation === "TB" ? ORG_SIBLING_GAP_TB : ORG_SIBLING_GAP_LR;
  const subtreeGap = orientation === "TB" ? ORG_SUBTREE_GAP_TB : ORG_SUBTREE_GAP_LR;

  const maxDepth = Math.max(...rankMaxMain.keys());
  const rankStart: number[] = [];
  const rankEnd: number[] = [];
  let mainCursor = 0;
  for (let d = 0; d <= maxDepth; d += 1) {
    const size = rankMaxMain.get(d) ?? ORG_NODE_MIN_HEIGHT;
    rankStart[d] = mainCursor;
    rankEnd[d] = mainCursor + size;
    mainCursor += size + rankGap;
  }

  // Pass 2: compute cross-axis span of every subtree.
  const spanCache = new Map<string, number>();
  const childAnchorOffset = new Map<string, number>();

  function getSubtreeSpan(node: OrgTreeNode): number {
    const cached = spanCache.get(node.id);
    if (cached !== undefined) return cached;

    const size = sizes.get(node.id)!;
    const ownCross = orientation === "TB" ? size.width : size.height;

    if (!isExpandedBranch(node)) {
      spanCache.set(node.id, ownCross);
      childAnchorOffset.set(node.id, ownCross / 2);
      return ownCross;
    }

    if (usesSpine(node)) {
      const spine = buildSpineLayout(node.children, sizes);
      const spineCenter = spine.leftMaxW + SPINE_CHANNEL_WIDTH / 2;
      const minLeft = Math.min(0, spineCenter - ownCross / 2);
      const maxRight = Math.max(spine.totalWidth, spineCenter + ownCross / 2);
      const span = maxRight - minLeft;
      spanCache.set(node.id, span);
      childAnchorOffset.set(node.id, spineCenter - minLeft);
      return span;
    }

    let childrenTotal = 0;
    const childCenters: number[] = [];
    node.children.forEach((child, idx) => {
      if (idx > 0) {
        const prev = node.children[idx - 1];
        const gap = isExpandedBranch(prev) || isExpandedBranch(child) ? subtreeGap : siblingGap;
        childrenTotal += gap;
      }
      const cSpan = getSubtreeSpan(child);
      const cAnchor = childAnchorOffset.get(child.id) ?? cSpan / 2;
      childCenters.push(childrenTotal + cAnchor);
      childrenTotal += cSpan;
    });

    const firstCenter = childCenters[0];
    const lastCenter = childCenters[childCenters.length - 1];
    const groupMid = (firstCenter + lastCenter) / 2;

    const minExtent = Math.min(0, groupMid - ownCross / 2);
    const maxExtent = Math.max(childrenTotal, groupMid + ownCross / 2);
    const span = maxExtent - minExtent;

    spanCache.set(node.id, span);
    childAnchorOffset.set(node.id, groupMid - minExtent);
    return span;
  }

  // Pass 3: place every node and compute exact orthogonal edge waypoints.
  const placedIds = new Set<string>();

  function pushNode(
    node: OrgTreeNode,
    x: number,
    y: number,
    depth: number,
    spineSide?: "left" | "right",
  ) {
    const size = sizes.get(node.id)!;
    const isCollapsed = collapsedIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const hiddenDescendantCount = isCollapsed && hasChildren ? countAllDescendants(node) : 0;
    if (hiddenDescendantCount > 0) {
      hiddenDescendantCounts.set(node.id, hiddenDescendantCount);
    }
    nodes.push({
      node,
      x,
      y,
      width: size.width,
      height: size.height,
      depth,
      tier: resolveOrgTier(node.kind, depth),
      hasChildren,
      isCollapsed,
      hiddenDescendantCount,
      directChildCount: node.children.length,
      spineSide,
    });
  }

  function place(node: OrgTreeNode, crossStart: number, depth: number): { center: number } {
    if (placedIds.has(node.id)) return { center: crossStart };
    placedIds.add(node.id);

    const size = sizes.get(node.id)!;
    const ownCross = orientation === "TB" ? size.width : size.height;
    const span = getSubtreeSpan(node);
    const anchor = childAnchorOffset.get(node.id) ?? span / 2;
    const parentCrossCenter = crossStart + anchor;
    const parentCrossPos = parentCrossCenter - ownCross / 2;
    const mainPos = rankStart[depth];

    const px = orientation === "TB" ? parentCrossPos : mainPos;
    const py = orientation === "TB" ? mainPos : parentCrossPos;
    pushNode(node, px, py, depth);

    if (!isExpandedBranch(node)) {
      return { center: parentCrossCenter };
    }

    if (usesSpine(node)) {
      const spine = buildSpineLayout(node.children, sizes);
      const spineX = parentCrossCenter;
      const startY = rankEnd[depth] + Math.round(ORG_RANK_GAP_TB * 0.72);
      const parentSourceX = px + size.width / 2;
      const parentSourceY = py + size.height;

      let rowY = startY;
      const rowCount = spine.rowHeights.length;
      for (let r = 0; r < rowCount; r += 1) {
        const rowH = spine.rowHeights[r];
        const leftChild = spine.left[r];
        const rightChild = spine.right[r];

        if (leftChild && !placedIds.has(leftChild.id)) {
          placedIds.add(leftChild.id);
          const ls = sizes.get(leftChild.id)!;
          const lx = spineX - SPINE_CHANNEL_WIDTH / 2 - ls.width;
          const ly = rowY + (rowH - ls.height) / 2;
          pushNode(leftChild, lx, ly, depth + 1, "left");
          const targetY = ly + ls.height / 2;
          edges.push({
            id: `${node.id}->${leftChild.id}`,
            source: node.id,
            target: leftChild.id,
            kind: "SPINE_LEFT",
            sourceHandle: "bottom",
            targetHandle: "right",
            busCoord: spineX,
            waypoints: [
              { x: parentSourceX, y: parentSourceY },
              { x: spineX, y: targetY },
              { x: lx + ls.width, y: targetY },
            ],
          });
        }

        if (rightChild && !placedIds.has(rightChild.id)) {
          placedIds.add(rightChild.id);
          const rs = sizes.get(rightChild.id)!;
          const rx = spineX + SPINE_CHANNEL_WIDTH / 2;
          const ry = rowY + (rowH - rs.height) / 2;
          pushNode(rightChild, rx, ry, depth + 1, "right");
          const targetY = ry + rs.height / 2;
          edges.push({
            id: `${node.id}->${rightChild.id}`,
            source: node.id,
            target: rightChild.id,
            kind: "SPINE_RIGHT",
            sourceHandle: "bottom",
            targetHandle: "left",
            busCoord: spineX,
            waypoints: [
              { x: parentSourceX, y: parentSourceY },
              { x: spineX, y: targetY },
              { x: rx, y: targetY },
            ],
          });
        }

        rowY += rowH + SPINE_ROW_GAP;
      }

      return { center: parentCrossCenter };
    }

    // Standard TB or LR subtree placement.
    let childrenTotal = 0;
    const childOffsets: number[] = [];
    const childCentersLocal: number[] = [];
    node.children.forEach((child, idx) => {
      if (idx > 0) {
        const prev = node.children[idx - 1];
        const gap = isExpandedBranch(prev) || isExpandedBranch(child) ? subtreeGap : siblingGap;
        childrenTotal += gap;
      }
      const cSpan = getSubtreeSpan(child);
      const cAnchor = childAnchorOffset.get(child.id) ?? cSpan / 2;
      childOffsets.push(childrenTotal);
      childCentersLocal.push(childrenTotal + cAnchor);
      childrenTotal += cSpan;
    });

    const groupMidLocal = (childCentersLocal[0] + childCentersLocal[childCentersLocal.length - 1]) / 2;
    const groupStart = parentCrossCenter - groupMidLocal;
    const busCoord = rankEnd[depth] + rankGap / 2;

    node.children.forEach((child, idx) => {
      const childStart = groupStart + childOffsets[idx];
      const { center: childCrossCenter } = place(child, childStart, depth + 1);
      const cs = sizes.get(child.id)!;

      if (orientation === "TB") {
        const sx = px + size.width / 2;
        const sy = py + size.height;
        const tx = childCrossCenter;
        const ty = rankStart[depth + 1];
        edges.push({
          id: `${node.id}->${child.id}`,
          source: node.id,
          target: child.id,
          kind: "TB",
          sourceHandle: "bottom",
          targetHandle: "top",
          busCoord,
          waypoints:
            Math.abs(sx - tx) < 0.5
              ? [
                  { x: sx, y: sy },
                  { x: tx, y: ty },
                ]
              : [
                  { x: sx, y: sy },
                  { x: sx, y: busCoord },
                  { x: tx, y: busCoord },
                  { x: tx, y: ty },
                ],
        });
      } else {
        const sx = px + size.width;
        const sy = py + size.height / 2;
        const tx = rankStart[depth + 1];
        const ty = childCrossCenter;
        edges.push({
          id: `${node.id}->${child.id}`,
          source: node.id,
          target: child.id,
          kind: "LR",
          sourceHandle: "right",
          targetHandle: "left",
          busCoord,
          waypoints:
            Math.abs(sy - ty) < 0.5
              ? [
                  { x: sx, y: sy },
                  { x: tx, y: ty },
                ]
              : [
                  { x: sx, y: sy },
                  { x: busCoord, y: sy },
                  { x: busCoord, y: ty },
                  { x: tx, y: ty },
                ],
        });
        void cs;
      }
    });

    return { center: parentCrossCenter };
  }

  let rootCursor = 0;
  const rootGap = orientation === "TB" ? ORG_SUBTREE_GAP_TB * 1.4 : ORG_SUBTREE_GAP_LR * 1.4;
  for (const root of tree) {
    place(root, rootCursor, 0);
    rootCursor += getSubtreeSpan(root) + rootGap;
  }

  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxX = Math.max(...nodes.map((n) => n.x + n.width));
  const maxY = Math.max(...nodes.map((n) => n.y + n.height));

  return {
    nodes,
    edges,
    hiddenDescendantCounts,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}

/**
 * Checks whether any orthogonal segment in `waypoints` strictly passes through
 * the interior of `rect` (shrunk by `epsilon` so endpoint touches do not count).
 */
export function edgeIntersectsRect(
  waypoints: readonly OrgWaypoint[],
  rect: OrgRect,
  epsilon = 0.5,
): boolean {
  const left = rect.x + epsilon;
  const right = rect.x + rect.width - epsilon;
  const top = rect.y + epsilon;
  const bottom = rect.y + rect.height - epsilon;
  if (left >= right || top >= bottom) return false;

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const isVertical = Math.abs(a.x - b.x) < 0.01;
    const isHorizontal = Math.abs(a.y - b.y) < 0.01;

    if (isVertical) {
      const x = a.x;
      const yMin = Math.min(a.y, b.y);
      const yMax = Math.max(a.y, b.y);
      if (x > left && x < right && yMax > top && yMin < bottom) {
        return true;
      }
    } else if (isHorizontal) {
      const y = a.y;
      const xMin = Math.min(a.x, b.x);
      const xMax = Math.max(a.x, b.x);
      if (y > top && y < bottom && xMax > left && xMin < right) {
        return true;
      }
    }
  }
  return false;
}

/** Returns the subtree rooted at `focusId` for Focus Branch mode. */
export function extractSubtree(
  tree: readonly OrgTreeNode[],
  focusId: string | null,
): OrgTreeNode[] {
  if (!focusId) return [...tree];
  const stack = [...tree];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.id === focusId) return [current];
    for (const child of current.children) stack.push(child);
  }
  return [...tree];
}

/**
 * Returns the ordered ancestor chain `[rootId, ..., parentId, targetId]`
 * within `tree`, or `[]` when not found.
 */
export function getAncestorIds(
  tree: readonly OrgTreeNode[],
  targetId: string,
): string[] {
  function dfs(node: OrgTreeNode, trail: string[], seen: Set<string>): string[] | null {
    if (seen.has(node.id)) return null;
    const nextTrail = [...trail, node.id];
    if (node.id === targetId) return nextTrail;
    const nextSeen = new Set(seen);
    nextSeen.add(node.id);
    for (const child of node.children) {
      const found = dfs(child, nextTrail, nextSeen);
      if (found) return found;
    }
    return null;
  }

  for (const root of tree) {
    const found = dfs(root, [], new Set());
    if (found) return found;
  }
  return [];
}

/**
 * Computes a readable initial viewport targeting 85–100% zoom so executive
 * charts are never shrunk to unreadable 20–30% thumbnails on load.
 */
export function computeReadableViewport(
  layout: OrgChartLayout,
  viewportWidth: number,
  viewportHeight: number,
  orientation: OrgOrientation,
): OrgViewport {
  if (layout.nodes.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { x: 0, y: 0, zoom: 1 };
  }

  const padX = 56;
  const padY = 48;
  const availW = Math.max(120, viewportWidth - padX * 2);
  const availH = Math.max(120, viewportHeight - padY * 2);

  const fitZoom = Math.min(
    availW / Math.max(1, layout.bounds.width),
    availH / Math.max(1, layout.bounds.height),
  );

  // If the whole chart fits cleanly at >= 85%, center everything.
  if (fitZoom >= 0.85) {
    const zoom = Math.min(1, Math.max(0.85, fitZoom));
    const centerX = layout.bounds.minX + layout.bounds.width / 2;
    const centerY = layout.bounds.minY + layout.bounds.height / 2;
    return {
      x: viewportWidth / 2 - centerX * zoom,
      y: viewportHeight / 2 - centerY * zoom,
      zoom,
    };
  }

  // Otherwise preserve readability (~92% zoom) and frame the root & upper tiers.
  const zoom = 0.92;
  const root = layout.nodes.find((n) => n.depth === 0) ?? layout.nodes[0];
  const rootCenterX = root.x + root.width / 2;
  const rootCenterY = root.y + root.height / 2;

  if (orientation === "TB") {
    return {
      x: viewportWidth / 2 - rootCenterX * zoom,
      y: 40 - layout.bounds.minY * zoom,
      zoom,
    };
  }

  return {
    x: 48 - layout.bounds.minX * zoom,
    y: viewportHeight / 2 - rootCenterY * zoom,
    zoom,
  };
}

export function findMatchingUnits(
  units: readonly OrgUnit[],
  query: string,
): OrgUnit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const scored: { unit: OrgUnit; score: number }[] = [];
  for (const unit of units) {
    const name = unit.name.toLowerCase();
    const code = unit.code.toLowerCase();
    const team = unit.supportTeam?.toLowerCase() ?? "";
    const desc = unit.description?.toLowerCase() ?? "";
    let score = 0;
    if (name === needle || code === needle) score = 4;
    else if (name.startsWith(needle) || code.startsWith(needle)) score = 3;
    else if (name.includes(needle) || code.includes(needle)) score = 2;
    else if (team.includes(needle) || desc.includes(needle)) score = 1;
    if (score > 0) scored.push({ unit, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.unit.name.localeCompare(b.unit.name, undefined, { numeric: true, sensitivity: "base" }),
  );
  return scored.map((entry) => entry.unit);
}

export function findMatchingUnitIds(
  units: readonly OrgUnit[],
  query: string,
): Set<string> {
  return new Set(findMatchingUnits(units, query).map((u) => u.id));
}
