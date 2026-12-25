import { describe, expect, it } from "vitest";

import {
  buildFilteredOrgTree,
  computeOrgChartLayout,
  findMatchingUnitIds,
  ORG_NODE_HEIGHT,
  ORG_NODE_WIDTH,
} from "@/components/itam/org-layout";
import type { OrgTreeNode, OrgUnit } from "@/components/itam/types";

function makeUnit(
  id: string,
  name: string,
  kind: OrgUnit["kind"],
  parentId: string | null = null,
  extras: Partial<OrgUnit> = {},
): OrgUnit {
  return {
    id,
    code: id.toUpperCase(),
    name,
    kind,
    parentId,
    supportTeam: null,
    description: null,
    externalSource: "NATIVE",
    assetCount: 0,
    personCount: 0,
    activeDeviceCount: 0,
    offlineDeviceCount: 0,
    subtree: { assetCount: 0, personCount: 0, activeDeviceCount: 0, offlineDeviceCount: 0 },
    ...extras,
  };
}

function makeNode(
  id: string,
  name: string,
  kind: OrgTreeNode["kind"],
  children: OrgTreeNode[] = [],
  extras: Partial<OrgTreeNode> = {},
): OrgTreeNode {
  return {
    ...makeUnit(id, name, kind, null, extras),
    children,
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

describe("buildFilteredOrgTree", () => {
  it("keeps ORGANIZATION + DEPARTMENT and re-parents across hidden LOCATION nodes", () => {
    const units: OrgUnit[] = [
      makeUnit("pace", "PACE", "ORGANIZATION", null),
      makeUnit("pace181", "PACE 181", "LOCATION", "pace"),
      makeUnit("181-b2", "181-B2", "LOCATION", "pace181"),
      makeUnit("bod", "BOD", "DEPARTMENT", "pace181"),
      makeUnit("ops", "Vận hành", "DEPARTMENT", "bod"),
      makeUnit("it", "IT", "DEPARTMENT", "ops"),
    ];

    const deptTree = buildFilteredOrgTree(units, "DEPARTMENT");
    expect(deptTree).toHaveLength(1);
    expect(deptTree[0].id).toBe("pace");
    expect(deptTree[0].children.map((c) => c.id)).toEqual(["bod"]);
    expect(deptTree[0].children[0].children.map((c) => c.id)).toEqual(["ops"]);
  });

  it("keeps ORGANIZATION + LOCATION with natural numeric sorting", () => {
    const units: OrgUnit[] = [
      makeUnit("pace", "PACE", "ORGANIZATION", null),
      makeUnit("pace181", "PACE 181", "LOCATION", "pace"),
      makeUnit("l10", "181-L10", "LOCATION", "pace181"),
      makeUnit("l2", "181-L2", "LOCATION", "pace181"),
      makeUnit("l1", "181-L1", "LOCATION", "pace181"),
      makeUnit("bod", "BOD", "DEPARTMENT", "pace181"),
    ];

    const locTree = buildFilteredOrgTree(units, "LOCATION");
    expect(locTree[0].children.map((c) => c.id)).toEqual(["pace181"]);
    expect(locTree[0].children[0].children.map((c) => c.name)).toEqual([
      "181-L1",
      "181-L2",
      "181-L10",
    ]);
  });
});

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

  it("packs 12 floor locations into a compact readable 3-column grid", () => {
    const floors = Array.from({ length: 12 }, (_, idx) =>
      makeNode(`f${idx}`, `181-L${idx + 1}`, "LOCATION"),
    );
    const tree = [makeNode("pace", "PACE", "ORGANIZATION", [makeNode("p181", "PACE 181", "LOCATION", floors)])];
    const layout = computeOrgChartLayout(tree, {
      orientation: "TB",
      collapsedIds: new Set(),
    });
    expect(layout.nodes).toHaveLength(14);
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        expect(rectsOverlap(layout.nodes[i], layout.nodes[j])).toBe(false);
      }
    }
    const minX = Math.min(...layout.nodes.map((n) => n.x));
    const maxX = Math.max(...layout.nodes.map((n) => n.x + ORG_NODE_WIDTH));
    expect(maxX - minX).toBeLessThan(1000);
  });

  it("packs mixed branch + leaf children without overlaps", () => {
    const tree = [
      makeNode("ops", "Vận hành", "DEPARTMENT", [
        makeNode("digitech", "DigiTech", "DEPARTMENT", [
          makeNode("data", "DATA", "DEPARTMENT"),
          makeNode("dev", "DEV", "DEPARTMENT"),
          makeNode("it", "IT", "DEPARTMENT"),
        ]),
        makeNode("csc", "CSC", "DEPARTMENT"),
        makeNode("fin", "FIN", "DEPARTMENT"),
        makeNode("hr", "HR", "DEPARTMENT"),
        makeNode("marcom", "MarCom", "DEPARTMENT"),
        makeNode("rnd", "R&D", "DEPARTMENT"),
      ]),
    ];
    const layout = computeOrgChartLayout(tree, {
      orientation: "TB",
      collapsedIds: new Set(),
    });
    expect(layout.nodes).toHaveLength(10);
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
