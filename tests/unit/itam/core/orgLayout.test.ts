import { describe, expect, it } from "vitest";

import {
  computeOrgChartLayout,
  findMatchingUnitIds,
  ORG_NODE_HEIGHT,
  ORG_NODE_WIDTH,
} from "@/components/itam/org-layout";
import type { OrgTreeNode } from "@/components/itam/types";

function makeNode(
  id: string,
  name: string,
  kind: OrgTreeNode["kind"],
  children: OrgTreeNode[] = [],
  extras: Partial<OrgTreeNode> = {},
): OrgTreeNode {
  return {
    id,
    code: id.toUpperCase(),
    name,
    kind,
    parentId: null,
    supportTeam: null,
    description: null,
    externalSource: "NATIVE",
    assetCount: 0,
    personCount: 0,
    activeDeviceCount: 0,
    offlineDeviceCount: 0,
    subtree: { assetCount: 0, personCount: 0, activeDeviceCount: 0, offlineDeviceCount: 0 },
    children,
    ...extras,
  };
}

function rectsOverlap(
  a: { x: number; y: number },
  b: { x: number; y: number },
): boolean {
  return !(
    a.x + ORG_NODE_WIDTH <= b.x ||
    b.x + ORG_NODE_WIDTH <= a.x ||
    a.y + ORG_NODE_HEIGHT <= b.y ||
    b.y + ORG_NODE_HEIGHT <= a.y
  );
}

const sampleTree: OrgTreeNode[] = [
  makeNode("pace", "PACE", "ORGANIZATION", [
    makeNode("pace181", "PACE 181", "LOCATION", [
      makeNode("bod", "BOD", "DEPARTMENT", [
        makeNode("ops", "Vận hành", "DEPARTMENT", [
          makeNode("csc", "CSC", "DEPARTMENT"),
          makeNode("digitech", "DigiTech", "DEPARTMENT", [
            makeNode("data", "DATA", "DEPARTMENT"),
            makeNode("dev", "DEV", "DEPARTMENT"),
          ]),
        ]),
      ]),
    ]),
  ]),
  makeNode("branch2", "PACE Hanoi", "LOCATION", [
    makeNode("hn-sales", "Sales", "DEPARTMENT"),
  ]),
];

describe("computeOrgChartLayout", () => {
  it.each(["TB", "LR"] as const)("produces non-overlapping layout in %s orientation", (orientation) => {
    const layout = computeOrgChartLayout(sampleTree, {
      orientation,
      collapsedIds: new Set(),
    });
    expect(layout.nodes).toHaveLength(10);
    expect(layout.edges).toHaveLength(8);

    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        expect(rectsOverlap(layout.nodes[i], layout.nodes[j])).toBe(false);
      }
    }
  });

  it("centers a parent over its direct children in TB orientation", () => {
    const tree = [
      makeNode("parent", "Parent", "ORGANIZATION", [
        makeNode("c1", "Child 1", "DEPARTMENT"),
        makeNode("c2", "Child 2", "DEPARTMENT"),
      ]),
    ];
    const layout = computeOrgChartLayout(tree, {
      orientation: "TB",
      collapsedIds: new Set(),
    });
    const byId = Object.fromEntries(layout.nodes.map((item) => [item.node.id, item]));
    const childrenMidX = (byId.c1.x + byId.c2.x + ORG_NODE_WIDTH) / 2;
    const parentMidX = byId.parent.x + ORG_NODE_WIDTH / 2;
    expect(parentMidX).toBeCloseTo(childrenMidX, 4);
  });

  it("hides descendants when collapsed and counts them accurately", () => {
    const layout = computeOrgChartLayout(sampleTree, {
      orientation: "TB",
      collapsedIds: new Set(["digitech"]),
    });
    const ids = new Set(layout.nodes.map((n) => n.node.id));
    expect(ids.has("digitech")).toBe(true);
    expect(ids.has("data")).toBe(false);
    expect(ids.has("dev")).toBe(false);
    expect(layout.hiddenDescendantCounts.get("digitech")).toBe(2);
    expect(layout.nodes.find((n) => n.node.id === "digitech")?.isCollapsed).toBe(true);
  });
});

describe("findMatchingUnitIds", () => {
  it("matches by name, code, support team, or description case-insensitively", () => {
    const units = [
      makeNode("u1", "DigiTech", "DEPARTMENT", [], { supportTeam: "Platform Squad" }),
      makeNode("u2", "Finance", "DEPARTMENT", [], { description: "Accounting ops" }),
      makeNode("u3", "HR", "DEPARTMENT"),
    ];
    expect(findMatchingUnitIds(units, "")).toEqual(new Set());
    expect(findMatchingUnitIds(units, "digitech")).toEqual(new Set(["u1"]));
    expect(findMatchingUnitIds(units, "platform")).toEqual(new Set(["u1"]));
    expect(findMatchingUnitIds(units, "accounting")).toEqual(new Set(["u2"]));
    expect(findMatchingUnitIds(units, "u3")).toEqual(new Set(["u3"]));
  });
});
