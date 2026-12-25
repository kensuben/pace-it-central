import { describe, expect, it } from "vitest";

import {
  analyzeOrgHierarchy,
  buildFilteredOrgTree,
  computeOrgChartLayout,
  computeReadableViewport,
  edgeIntersectsRect,
  extractSubtree,
  findMatchingUnitIds,
  findMatchingUnits,
  getAncestorIds,
  hasDistinctCode,
  type OrgChartLayout,
  type OrgOrientation,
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

function buildPaceUnits(): OrgUnit[] {
  return [
    makeUnit("pace", "PACE", "ORGANIZATION", null, { code: "PACE" }),
    makeUnit("pace-181", "PACE 181", "LOCATION", "pace", { code: "PACE181" }),
    ...Array.from({ length: 12 }, (_, i) =>
      makeUnit(
        i === 0 ? "181-b2" : `181-l${i}`,
        i === 0 ? "181-B2" : `181-L${i}`,
        "LOCATION",
        "pace-181",
        { assetCount: 5 + i, personCount: i === 0 ? 0 : 4 + i },
      ),
    ),
    makeUnit("hno", "HNO", "LOCATION", "pace", { code: "HNO", assetCount: 10, personCount: 9 }),
    makeUnit("bod", "BOD", "DEPARTMENT", "pace-181", { code: "BOD", personCount: 3 }),
    makeUnit("ops", "Bộ phận vận hành", "DEPARTMENT", "bod", { code: "VH", personCount: 2 }),
    makeUnit("csc", "CSC", "DEPARTMENT", "ops", { assetCount: 14, personCount: 12 }),
    makeUnit("digitech", "DigiTech", "DEPARTMENT", "ops", { code: "DigiTech", assetCount: 8, personCount: 4 }),
    makeUnit("data", "DATA", "DEPARTMENT", "digitech", { assetCount: 10, personCount: 6 }),
    makeUnit("dev", "DEV", "DEPARTMENT", "digitech", { assetCount: 16, personCount: 11 }),
    makeUnit("it", "IT", "DEPARTMENT", "digitech", { assetCount: 24, personCount: 7 }),
    makeUnit("fin", "Fin", "DEPARTMENT", "ops", { assetCount: 9, personCount: 8 }),
    makeUnit("hra", "HR&A", "DEPARTMENT", "ops", { assetCount: 12, personCount: 9 }),
    makeUnit("marcom", "MarCom", "DEPARTMENT", "ops", { assetCount: 15, personCount: 12 }),
    makeUnit("rnd", "R&D", "DEPARTMENT", "ops", { assetCount: 8, personCount: 6 }),
    makeUnit("sales", "Sales", "DEPARTMENT", "ops", { assetCount: 18, personCount: 15 }),
    makeUnit("legal", "Legal", "DEPARTMENT", "ops", { assetCount: 4, personCount: 3 }),
    makeUnit("training", "Training", "DEPARTMENT", "ops", { assetCount: 11, personCount: 9 }),
    makeUnit("pmo", "PMO", "DEPARTMENT", "ops", { assetCount: 6, personCount: 5 }),
    makeUnit("qa", "QA", "DEPARTMENT", "ops", { assetCount: 7, personCount: 5 }),
    makeUnit("admin", "Admin", "DEPARTMENT", "ops", { assetCount: 5, personCount: 4 }),
  ];
}

function buildSyntheticUnits(totalNodes: number): OrgUnit[] {
  const units: OrgUnit[] = [makeUnit("root", "Enterprise Root", "ORGANIZATION", null, { code: "ENT" })];
  const branching = 5;
  for (let i = 1; i < totalNodes; i += 1) {
    const parentIdx = Math.floor((i - 1) / branching);
    const parentId = parentIdx === 0 ? "root" : `n${parentIdx}`;
    units.push(
      makeUnit(`n${i}`, `Department Unit ${i} with Vietnamese Phòng ban`, "DEPARTMENT", parentId, {
        code: `D${i}`,
        personCount: i % 12,
        assetCount: i % 20,
      }),
    );
  }
  return units;
}

function assertCleanGeometry(layout: OrgChartLayout) {
  // Zero node-node overlaps using actual measured/estimated dimensions.
  for (let i = 0; i < layout.nodes.length; i += 1) {
    const a = layout.nodes[i];
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const b = layout.nodes[j];
      const overlaps = !(
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x ||
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y
      );
      expect(overlaps, `Nodes ${a.node.id} and ${b.node.id} overlap`).toBe(false);
    }
  }

  // Zero edge-segment intersections with any node body interior.
  for (const edge of layout.edges) {
    for (const item of layout.nodes) {
      const hits = edgeIntersectsRect(edge.waypoints, {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
      });
      expect(hits, `Edge ${edge.id} intersects node body ${item.node.id}`).toBe(false);
    }
  }
}

describe("analyzeOrgHierarchy & buildFilteredOrgTree", () => {
  it("re-parents departments across hidden LOCATION nodes without mutating data", () => {
    const units = buildPaceUnits();
    const tree = buildFilteredOrgTree(units, "DEPARTMENT");
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe("pace");
    expect(tree[0].children.map((c) => c.id)).toEqual(["bod"]);
    expect(tree[0].children[0].children.map((c) => c.id)).toEqual(["ops"]);
  });

  it("keeps locations with natural numeric sorting (181-B2, 181-L1..181-L11)", () => {
    const units = buildPaceUnits();
    const tree = buildFilteredOrgTree(units, "LOCATION");
    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((c) => c.id)).toEqual(["hno", "pace-181"]);
    const pace181 = tree[0].children.find((c) => c.id === "pace-181")!;
    expect(pace181.children.map((c) => c.name)).toEqual([
      "181-B2",
      "181-L1",
      "181-L2",
      "181-L3",
      "181-L4",
      "181-L5",
      "181-L6",
      "181-L7",
      "181-L8",
      "181-L9",
      "181-L10",
      "181-L11",
    ]);
  });

  it("flags missing parent references and cycles without freezing", () => {
    const units: OrgUnit[] = [
      makeUnit("orphan", "Orphan Dept", "DEPARTMENT", "does-not-exist"),
      makeUnit("cyc-a", "Cycle A", "DEPARTMENT", "cyc-b"),
      makeUnit("cyc-b", "Cycle B", "DEPARTMENT", "cyc-a"),
      makeUnit("self", "Self Loop", "DEPARTMENT", "self"),
    ];
    const analysis = analyzeOrgHierarchy(units, "DEPARTMENT");
    expect(analysis.issues.some((i) => i.unitId === "orphan" && i.kind === "MISSING_PARENT")).toBe(true);
    expect(analysis.issues.some((i) => i.unitId === "cyc-a" && i.kind === "CYCLE")).toBe(true);
    expect(analysis.issues.some((i) => i.unitId === "cyc-b" && i.kind === "CYCLE")).toBe(true);
    expect(analysis.issues.some((i) => i.unitId === "self" && i.kind === "CYCLE")).toBe(true);
    expect(analysis.tree.length).toBe(4);
  });

  it("detects distinct vs redundant unit codes", () => {
    expect(hasDistinctCode({ code: "IT", name: "IT" })).toBe(false);
    expect(hasDistinctCode({ code: "PACE181", name: "PACE 181" })).toBe(true);
    expect(hasDistinctCode({ code: "VH", name: "Bộ phận vận hành" })).toBe(true);
  });
});

describe("computeOrgChartLayout geometry & integrity", () => {
  const orientations: OrgOrientation[] = ["TB", "LR"];

  it.each(orientations)("renders real PACE 17-department tree cleanly in %s mode", (orientation) => {
    const tree = buildFilteredOrgTree(buildPaceUnits(), "DEPARTMENT");
    const layout = computeOrgChartLayout(tree, { orientation, collapsedIds: new Set() });
    expect(layout.nodes).toHaveLength(18);
    expect(layout.edges).toHaveLength(17);
    assertCleanGeometry(layout);
  });

  it.each(orientations)("renders real PACE 14-location tree cleanly in %s mode (2-column spine in TB)", (orientation) => {
    const tree = buildFilteredOrgTree(buildPaceUnits(), "LOCATION");
    const layout = computeOrgChartLayout(tree, { orientation, collapsedIds: new Set() });
    expect(layout.nodes).toHaveLength(15);
    expect(layout.edges).toHaveLength(14);
    assertCleanGeometry(layout);

    if (orientation === "TB") {
      const spineNodes = layout.nodes.filter((n) => n.spineSide !== undefined);
      expect(spineNodes).toHaveLength(12);
      expect(layout.bounds.width).toBeLessThan(1000);
      const leftCount = spineNodes.filter((n) => n.spineSide === "left").length;
      const rightCount = spineNodes.filter((n) => n.spineSide === "right").length;
      expect(leftCount).toBe(6);
      expect(rightCount).toBe(6);
    }
  });

  it("centers parents over direct child groups in TB orientation", () => {
    const units: OrgUnit[] = [
      makeUnit("root", "Root", "ORGANIZATION", null),
      makeUnit("c1", "Child 1", "DEPARTMENT", "root"),
      makeUnit("c2", "Child 2", "DEPARTMENT", "root"),
    ];
    const layout = computeOrgChartLayout(buildFilteredOrgTree(units, "DEPARTMENT"), {
      orientation: "TB",
      collapsedIds: new Set(),
    });
    const byId = Object.fromEntries(layout.nodes.map((n) => [n.node.id, n]));
    const parentMid = byId.root.x + byId.root.width / 2;
    const childrenMid =
      (byId.c1.x + byId.c1.width / 2 + (byId.c2.x + byId.c2.width / 2)) / 2;
    expect(parentMid).toBeCloseTo(childrenMid, 3);
  });

  it("handles empty, single-node, multiple roots, deep 6-level, and long Vietnamese names", () => {
    expect(
      computeOrgChartLayout([], { orientation: "TB", collapsedIds: new Set() }).nodes,
    ).toHaveLength(0);

    const single = buildFilteredOrgTree([makeUnit("only", "Only Org", "ORGANIZATION")], "DEPARTMENT");
    expect(
      computeOrgChartLayout(single, { orientation: "TB", collapsedIds: new Set() }).nodes,
    ).toHaveLength(1);

    const deepUnits: OrgUnit[] = [];
    for (let i = 0; i < 6; i += 1) {
      deepUnits.push(
        makeUnit(
          `lvl${i}`,
          `Phòng ban Cấp ${i} Phát triển Sản phẩm & Công nghệ Số`,
          i === 0 ? "ORGANIZATION" : "DEPARTMENT",
          i === 0 ? null : `lvl${i - 1}`,
        ),
      );
    }
    deepUnits.push(makeUnit("root2", "Chi nhánh Thứ Hai", "ORGANIZATION", null));
    const deepLayout = computeOrgChartLayout(buildFilteredOrgTree(deepUnits, "DEPARTMENT"), {
      orientation: "TB",
      collapsedIds: new Set(),
    });
    assertCleanGeometry(deepLayout);
  });

  it("collapses branches accurately and hides descendants", () => {
    const tree = buildFilteredOrgTree(buildPaceUnits(), "DEPARTMENT");
    const layout = computeOrgChartLayout(tree, {
      orientation: "TB",
      collapsedIds: new Set(["digitech"]),
    });
    const ids = new Set(layout.nodes.map((n) => n.node.id));
    expect(ids.has("digitech")).toBe(true);
    expect(ids.has("data")).toBe(false);
    expect(ids.has("dev")).toBe(false);
    expect(ids.has("it")).toBe(false);
    expect(layout.hiddenDescendantCounts.get("digitech")).toBe(3);
  });
});

describe("Navigation, viewport & search helpers", () => {
  it("extracts subtree for Focus Branch mode and resolves ancestor paths", () => {
    const tree = buildFilteredOrgTree(buildPaceUnits(), "DEPARTMENT");
    expect(getAncestorIds(tree, "it")).toEqual(["pace", "bod", "ops", "digitech", "it"]);
    const focused = extractSubtree(tree, "digitech");
    expect(focused).toHaveLength(1);
    expect(focused[0].id).toBe("digitech");
    expect(focused[0].children.map((c) => c.id)).toEqual(["data", "dev", "it"]);
    expect(extractSubtree(tree, "missing")).toEqual(tree);
  });

  it("keeps initial readable viewport zoom between 85% and 100% even for huge trees", () => {
    const tree = buildFilteredOrgTree(buildSyntheticUnits(200), "DEPARTMENT");
    const layout = computeOrgChartLayout(tree, { orientation: "TB", collapsedIds: new Set() });
    const vp = computeReadableViewport(layout, 1440, 720, "TB");
    expect(vp.zoom).toBeGreaterThanOrEqual(0.85);
    expect(vp.zoom).toBeLessThanOrEqual(1);

    const lrVp = computeReadableViewport(layout, 1440, 720, "LR");
    expect(lrVp.zoom).toBeGreaterThanOrEqual(0.85);
    expect(lrVp.zoom).toBeLessThanOrEqual(1);
  });

  it("ranks exact search matches ahead of partial matches", () => {
    const units = buildPaceUnits();
    expect(findMatchingUnitIds(units, "")).toEqual(new Set());
    const hits = findMatchingUnits(units, "it");
    expect(hits[0].id).toBe("it");
  });
});

describe("Synthetic scale & performance tests (50 / 100 / 200 nodes)", () => {
  it.each([50, 100, 200])("lays out %d nodes with zero overlaps/intersections under 50ms", (count) => {
    const tree: OrgTreeNode[] = buildFilteredOrgTree(buildSyntheticUnits(count), "DEPARTMENT");
    const start = performance.now();
    const layout = computeOrgChartLayout(tree, { orientation: "TB", collapsedIds: new Set() });
    const elapsedMs = performance.now() - start;

    expect(layout.nodes).toHaveLength(count);
    expect(layout.edges).toHaveLength(count - 1);
    expect(elapsedMs).toBeLessThan(50);
    assertCleanGeometry(layout);
  });
});
