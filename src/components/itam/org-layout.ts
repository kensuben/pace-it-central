import type { OrgTreeNode, OrgUnit } from "./types";

export const ORG_NODE_WIDTH = 248;
export const ORG_NODE_HEIGHT = 118;
export const ORG_GAP_X = 28;
export const ORG_GAP_Y = 58;
export const LEAF_GRID_GAP_X = 20;
export const LEAF_GRID_GAP_Y = 18;

export type OrgOrientation = "TB" | "LR";
export type OrgChartFilter = "DEPARTMENT" | "LOCATION";

export interface PositionedOrgNode {
  node: OrgTreeNode;
  x: number;
  y: number;
  depth: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  hiddenDescendantCount: number;
}

export interface OrgChartEdge {
  id: string;
  source: string;
  target: string;
}

export interface OrgChartLayout {
  nodes: PositionedOrgNode[];
  edges: OrgChartEdge[];
  hiddenDescendantCounts: Map<string, number>;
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

/**
 * Builds a clean hierarchy containing only `ORGANIZATION` + the selected kind
 * (`DEPARTMENT` or `LOCATION`). When an intermediate node of the other kind is
 * hidden (for example `PACE 181` on the Departments tab), its descendants
 * automatically attach to their nearest visible ancestor (`PACE`).
 */
export function buildFilteredOrgTree(
  units: readonly OrgUnit[],
  filter: OrgChartFilter,
): OrgTreeNode[] {
  const allById = new Map(units.map((unit) => [unit.id, unit]));
  const kept = new Map<string, OrgTreeNode>();

  for (const unit of units) {
    if (unit.kind === "ORGANIZATION" || unit.kind === filter) {
      kept.set(unit.id, { ...unit, children: [] });
    }
  }

  const roots: OrgTreeNode[] = [];
  for (const node of kept.values()) {
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    let attachedParent: OrgTreeNode | undefined;

    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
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
  return roots;
}

function countAllDescendants(node: OrgTreeNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countAllDescendants(child);
  }
  return count;
}

function gridDims(count: number, maxCols: number) {
  const cols = Math.min(count, maxCols);
  const rows = Math.ceil(count / cols);
  const width = cols * ORG_NODE_WIDTH + (cols - 1) * LEAF_GRID_GAP_X;
  const height = rows * ORG_NODE_HEIGHT + (rows - 1) * LEAF_GRID_GAP_Y;
  return { cols, rows, width, height };
}

/**
 * Pure deterministic tree layout for both Top-Bottom (TB) and Left-Right (LR)
 * organization charts with compact multi-column leaf-grid packing in TB mode so
 * large floor/department lists remain readable without excessive zooming out.
 */
export function computeOrgChartLayout(
  tree: readonly OrgTreeNode[],
  options: { orientation: OrgOrientation; collapsedIds: ReadonlySet<string> },
): OrgChartLayout {
  const { orientation, collapsedIds } = options;
  const nodes: PositionedOrgNode[] = [];
  const edges: OrgChartEdge[] = [];
  const hiddenDescendantCounts = new Map<string, number>();

  const crossSize = orientation === "TB" ? ORG_NODE_WIDTH : ORG_NODE_HEIGHT;
  const crossGap = orientation === "TB" ? ORG_GAP_X : 24;
  const mainStep =
    orientation === "TB"
      ? ORG_NODE_HEIGHT + ORG_GAP_Y
      : ORG_NODE_WIDTH + 88;

  const spanCache = new Map<string, number>();

  function isExpandedBranch(node: OrgTreeNode): boolean {
    return !collapsedIds.has(node.id) && node.children.length > 0;
  }

  function tbChildrenPlan(node: OrgTreeNode) {
    const branchChildren: OrgTreeNode[] = [];
    const leafChildren: OrgTreeNode[] = [];
    for (const child of node.children) {
      if (isExpandedBranch(child)) branchChildren.push(child);
      else leafChildren.push(child);
    }

    if (branchChildren.length === 0 && leafChildren.length >= 4) {
      const cols = leafChildren.length >= 5 ? 3 : 2;
      return { kind: "leaf-grid" as const, branchChildren, leafChildren, cols };
    }
    if (branchChildren.length > 0 && leafChildren.length >= 3) {
      return { kind: "mixed-grid" as const, branchChildren, leafChildren, cols: 2 };
    }
    return { kind: "standard" as const, branchChildren, leafChildren, cols: 0 };
  }

  function subtreeSpan(node: OrgTreeNode): number {
    const cached = spanCache.get(node.id);
    if (cached !== undefined) return cached;
    if (!isExpandedBranch(node)) {
      spanCache.set(node.id, crossSize);
      return crossSize;
    }

    if (orientation === "TB") {
      const plan = tbChildrenPlan(node);
      if (plan.kind === "leaf-grid") {
        const { width } = gridDims(plan.leafChildren.length, plan.cols);
        const span = Math.max(crossSize, width);
        spanCache.set(node.id, span);
        return span;
      }
      if (plan.kind === "mixed-grid") {
        const branchSpans = plan.branchChildren.map((child) => subtreeSpan(child));
        const { width: gridWidth } = gridDims(plan.leafChildren.length, plan.cols);
        const blocksWidth =
          branchSpans.reduce((sum, s) => sum + s, 0) +
          gridWidth +
          crossGap * plan.branchChildren.length;
        const span = Math.max(crossSize, blocksWidth);
        spanCache.set(node.id, span);
        return span;
      }
    }

    const childrenSpan =
      node.children.reduce((sum, child) => sum + subtreeSpan(child), 0) +
      crossGap * (node.children.length - 1);
    const span = Math.max(crossSize, childrenSpan);
    spanCache.set(node.id, span);
    return span;
  }

  function pushNode(node: OrgTreeNode, x: number, y: number, depth: number) {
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
      depth,
      hasChildren,
      isCollapsed,
      hiddenDescendantCount,
    });
  }

  function placeLeafGrid(
    parentId: string,
    leaves: readonly OrgTreeNode[],
    startX: number,
    startY: number,
    cols: number,
    depth: number,
  ) {
    leaves.forEach((leaf, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = startX + col * (ORG_NODE_WIDTH + LEAF_GRID_GAP_X);
      const y = startY + row * (ORG_NODE_HEIGHT + LEAF_GRID_GAP_Y);
      edges.push({ id: `${parentId}->${leaf.id}`, source: parentId, target: leaf.id });
      pushNode(leaf, x, y, depth);
    });
  }

  function place(node: OrgTreeNode, crossStart: number, mainPos: number, depth: number): void {
    const span = subtreeSpan(node);
    const crossPos = crossStart + (span - crossSize) / 2;
    const x = orientation === "TB" ? crossPos : mainPos;
    const y = orientation === "TB" ? mainPos : crossPos;
    pushNode(node, x, y, depth);

    if (!isExpandedBranch(node)) return;

    const childMain = mainPos + mainStep;

    if (orientation === "TB") {
      const plan = tbChildrenPlan(node);
      if (plan.kind === "leaf-grid") {
        const { width } = gridDims(plan.leafChildren.length, plan.cols);
        const gridStartX = crossStart + (span - width) / 2;
        placeLeafGrid(node.id, plan.leafChildren, gridStartX, childMain, plan.cols, depth + 1);
        return;
      }
      if (plan.kind === "mixed-grid") {
        const { width: gridWidth } = gridDims(plan.leafChildren.length, plan.cols);
        const totalBlocksWidth =
          plan.branchChildren.reduce((sum, c) => sum + subtreeSpan(c), 0) +
          gridWidth +
          crossGap * plan.branchChildren.length;
        let cursor = crossStart + (span - totalBlocksWidth) / 2;

        for (const child of plan.branchChildren) {
          edges.push({ id: `${node.id}->${child.id}`, source: node.id, target: child.id });
          place(child, cursor, childMain, depth + 1);
          cursor += subtreeSpan(child) + crossGap;
        }
        placeLeafGrid(node.id, plan.leafChildren, cursor, childMain, plan.cols, depth + 1);
        return;
      }
    }

    const totalChildrenSpan =
      node.children.reduce((sum, child) => sum + subtreeSpan(child), 0) +
      crossGap * (node.children.length - 1);
    let cursor = crossStart + (span - totalChildrenSpan) / 2;

    for (const child of node.children) {
      edges.push({ id: `${node.id}->${child.id}`, source: node.id, target: child.id });
      place(child, cursor, childMain, depth + 1);
      cursor += subtreeSpan(child) + crossGap;
    }
  }

  let rootCursor = 0;
  const rootGap = orientation === "TB" ? ORG_GAP_X * 1.5 : 40;
  for (const root of tree) {
    place(root, rootCursor, 0, 0);
    rootCursor += subtreeSpan(root) + rootGap;
  }

  return { nodes, edges, hiddenDescendantCounts };
}

export function findMatchingUnitIds(
  units: readonly OrgUnit[],
  query: string,
): Set<string> {
  const needle = query.trim().toLowerCase();
  if (!needle) return new Set();
  const matches = new Set<string>();
  for (const unit of units) {
    if (
      unit.name.toLowerCase().includes(needle) ||
      unit.code.toLowerCase().includes(needle) ||
      (unit.supportTeam?.toLowerCase().includes(needle) ?? false) ||
      (unit.description?.toLowerCase().includes(needle) ?? false)
    ) {
      matches.add(unit.id);
    }
  }
  return matches;
}
