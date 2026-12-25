import type { OrgTreeNode, OrgUnit } from "./types";

export const ORG_NODE_WIDTH = 264;
export const ORG_NODE_HEIGHT = 132;
export const ORG_GAP_X = 44;
export const ORG_GAP_Y = 72;

export type OrgOrientation = "TB" | "LR";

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

function countAllDescendants(node: OrgTreeNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countAllDescendants(child);
  }
  return count;
}

/**
 * Pure deterministic tree layout for both Top-Bottom (TB) and Left-Right (LR)
 * organization charts with zero sibling/subtree overlap and collapse support.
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
  const crossGap = orientation === "TB" ? ORG_GAP_X : 28;
  const mainStep =
    orientation === "TB"
      ? ORG_NODE_HEIGHT + ORG_GAP_Y
      : ORG_NODE_WIDTH + 92;

  const spanCache = new Map<string, number>();

  function subtreeSpan(node: OrgTreeNode): number {
    const cached = spanCache.get(node.id);
    if (cached !== undefined) return cached;
    const isCollapsed = collapsedIds.has(node.id);
    const visibleChildren = isCollapsed ? [] : node.children;
    if (visibleChildren.length === 0) {
      spanCache.set(node.id, crossSize);
      return crossSize;
    }
    const childrenSpan =
      visibleChildren.reduce((sum, child) => sum + subtreeSpan(child), 0) +
      crossGap * (visibleChildren.length - 1);
    const span = Math.max(crossSize, childrenSpan);
    spanCache.set(node.id, span);
    return span;
  }

  function place(node: OrgTreeNode, crossStart: number, depth: number): void {
    const span = subtreeSpan(node);
    const isCollapsed = collapsedIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const hiddenDescendantCount = isCollapsed && hasChildren ? countAllDescendants(node) : 0;
    if (hiddenDescendantCount > 0) {
      hiddenDescendantCounts.set(node.id, hiddenDescendantCount);
    }

    const crossPos = crossStart + (span - crossSize) / 2;
    const mainPos = depth * mainStep;

    nodes.push({
      node,
      x: orientation === "TB" ? crossPos : mainPos,
      y: orientation === "TB" ? mainPos : crossPos,
      depth,
      hasChildren,
      isCollapsed,
      hiddenDescendantCount,
    });

    if (isCollapsed || !hasChildren) return;

    const totalChildrenSpan =
      node.children.reduce((sum, child) => sum + subtreeSpan(child), 0) +
      crossGap * (node.children.length - 1);
    let cursor = crossStart + (span - totalChildrenSpan) / 2;

    for (const child of node.children) {
      edges.push({
        id: `${node.id}->${child.id}`,
        source: node.id,
        target: child.id,
      });
      place(child, cursor, depth + 1);
      cursor += subtreeSpan(child) + crossGap;
    }
  }

  let rootCursor = 0;
  const rootGap = orientation === "TB" ? ORG_GAP_X * 1.5 : 44;
  for (const root of tree) {
    place(root, rootCursor, 0);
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
