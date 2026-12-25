/** @vitest-environment jsdom */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrgDetailDrawer } from "@/components/itam/org-detail-drawer";
import { OrgMobileTree } from "@/components/itam/org-mobile-tree";
import { buildFilteredOrgTree } from "@/components/itam/org-layout";
import { OrganizationNode } from "@/components/itam/org-node";
import type { OrgTreeNode, OrgUnit } from "@/components/itam/types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeUnit(id: string, name: string, kind: OrgUnit["kind"], parentId: string | null = null, extras: Partial<OrgUnit> = {}): OrgUnit {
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

describe("OrganizationNode progressive disclosure & accessibility", () => {
  it("hides duplicate code and zero-value metric footer on empty leaf nodes", () => {
    const unit: OrgTreeNode = {
      ...makeUnit("it", "IT", "DEPARTMENT", "digitech", { code: "IT" }),
      children: [],
    };
    render(
      <ReactFlowProvider>
        <OrganizationNode
          data={{
            unit,
            tier: "DEPARTMENT",
            orientation: "TB",
            hasChildren: false,
            directChildCount: 0,
            isCollapsed: false,
            hiddenDescendantCount: 0,
            selected: false,
            isMatch: false,
            isOnActivePath: false,
            dimmed: false,
            canEdit: false,
            onSelect: vi.fn(),
            onToggleCollapse: vi.fn(),
            onAddChild: vi.fn(),
          }}
          deletable={false}
          draggable={false}
          dragging={false}
          id="it"
          isConnectable={false}
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          selectable={false}
          selected={false}
          type="organizationNode"
          zIndex={1}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByRole("button", { name: /IT, Department/i })).toBeVisible();
    // Duplicate "IT" badge should not render separately
    expect(screen.getAllByText("IT")).toHaveLength(1);
    expect(screen.queryByText(/units?/i)).not.toBeInTheDocument();
  });

  it("renders accessible expand/collapse button and distinct code when populated", () => {
    const onToggleCollapse = vi.fn();
    const unit: OrgTreeNode = {
      ...makeUnit("ops", "Bộ phận vận hành", "DEPARTMENT", "bod", {
        code: "VH",
        subtree: { assetCount: 12, personCount: 8, activeDeviceCount: 2, offlineDeviceCount: 0 },
      }),
      children: [],
    };
    render(
      <ReactFlowProvider>
        <OrganizationNode
          data={{
            unit,
            tier: "DIVISION",
            orientation: "TB",
            hasChildren: true,
            directChildCount: 5,
            isCollapsed: true,
            hiddenDescendantCount: 9,
            selected: true,
            isMatch: false,
            isOnActivePath: true,
            dimmed: false,
            canEdit: true,
            onSelect: vi.fn(),
            onToggleCollapse,
            onAddChild: vi.fn(),
          }}
          deletable={false}
          draggable={false}
          dragging={false}
          id="ops"
          isConnectable={false}
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          selectable={false}
          selected={true}
          type="organizationNode"
          zIndex={1}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByText("VH")).toBeVisible();
    expect(screen.getByText("5")).toBeVisible();
    const toggle = screen.getByRole("button", { name: "Expand Bộ phận vận hành" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("+9");
    fireEvent.click(toggle);
    expect(onToggleCollapse).toHaveBeenCalledWith("ops");
  });
});

describe("OrgMobileTree", () => {
  it("expands rows and selects units cleanly", () => {
    const units = [
      makeUnit("pace", "PACE", "ORGANIZATION", null),
      makeUnit("bod", "BOD", "DEPARTMENT", "pace"),
      makeUnit("ops", "Vận hành", "DEPARTMENT", "bod"),
      makeUnit("hr", "HR", "DEPARTMENT", "bod"),
      makeUnit("it", "IT", "DEPARTMENT", "ops"),
    ];
    const tree = buildFilteredOrgTree(units, "DEPARTMENT");
    const onSelect = vi.fn();
    render(
      <OrgMobileTree
        byId={new Map(units.map((u) => [u.id, u]))}
        focusedBranchId={null}
        fullTree={tree}
        hasSearch={false}
        matchIds={new Set()}
        onFocusBranch={vi.fn()}
        onSelect={onSelect}
        selectedId={null}
        tree={tree}
      />,
    );

    expect(screen.getByText("PACE")).toBeVisible();
    expect(screen.getByText("BOD")).toBeVisible();
    expect(screen.getByText("Vận hành")).toBeVisible();
    expect(screen.queryByText("IT")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand Vận hành" }));
    expect(screen.getByText("IT")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "IT" }));
    expect(onSelect).toHaveBeenCalledWith("it");
  });
});

describe("OrgDetailDrawer live data & RBAC", () => {
  it("loads members/assets from API and hides edit/delete for read-only users", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/api/people")) {
        return {
          ok: true,
          json: async () => ({
            data: [
              {
                id: "p1",
                fullName: "Nguyễn Thành Nhân",
                email: "nhan@pace.edu.vn",
                employeeCode: "P01",
                phone: null,
                title: "IT Infrastructure Lead",
                departmentId: "it",
                locationId: "loc1",
                isActive: true,
                externalSource: "NATIVE",
                department: { id: "it", code: "IT", name: "IT" },
                location: { id: "loc1", code: "181-B2", name: "181-B2" },
                _count: { assets: 1 },
              },
            ],
            meta: { total: 1 },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          data: [
            {
              id: "a1",
              assetTag: "FW-01",
              name: "Sophos XGS",
              category: "FIREWALL",
              status: "IN_USE",
              orgUnit: { id: "it", code: "IT", name: "IT" },
              location: { id: "loc1", code: "181-B2", name: "181-B2" },
            },
          ],
          meta: { total: 1 },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const unit = makeUnit("it", "IT", "DEPARTMENT", "digitech", {
      assetCount: 1,
      personCount: 1,
      subtree: { assetCount: 1, personCount: 1, activeDeviceCount: 0, offlineDeviceCount: 0 },
    });

    const { rerender } = render(
      <OrgDetailDrawer
        canEdit={false}
        childrenUnits={[]}
        isFocusedBranch={false}
        onAddChild={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onFocusBranch={vi.fn()}
        onSelectUnit={vi.fn()}
        onViewMembers={vi.fn()}
        parent={makeUnit("digitech", "DigiTech", "DEPARTMENT", "ops")}
        pathUnits={[unit]}
        unit={unit}
        variant="desktop"
      />,
    );

    await waitFor(() => expect(screen.getByText("Sophos XGS")).toBeVisible());
    expect(screen.getByText("Department Head")).toBeVisible();
    expect(screen.getByText("181-B2")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add child" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit IT" })).not.toBeInTheDocument();

    rerender(
      <OrgDetailDrawer
        canEdit={true}
        childrenUnits={[]}
        isFocusedBranch={false}
        onAddChild={vi.fn()}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onFocusBranch={vi.fn()}
        onSelectUnit={vi.fn()}
        onViewMembers={vi.fn()}
        parent={makeUnit("digitech", "DigiTech", "DEPARTMENT", "ops")}
        pathUnits={[unit]}
        unit={unit}
        variant="desktop"
      />,
    );
    expect(screen.getByRole("button", { name: "Add child" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit IT" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete IT" })).toBeVisible();
  });
});
