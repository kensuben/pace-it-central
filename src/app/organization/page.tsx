"use client";

import {
  Building2,
  Layers,
  ListTree,
  MapPin,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { confirmDelete } from "@/components/itam/delete";
import { EntityFormModal } from "@/components/itam/entity-form-modal";
import { buildQuery, canEditItam, flattenTree, humanize } from "@/components/itam/format";
import { OrgChartCanvas } from "@/components/itam/org-chart-canvas";
import { buildFilteredOrgTree, type OrgChartFilter } from "@/components/itam/org-layout";
import { Badge } from "@/components/itam/status-badges";
import type { OrgData, OrgKind, OrgUnit, Person } from "@/components/itam/types";
import {
  DataTable,
  EmptyState,
  ErrorNotice,
  inputClass,
  Pager,
  ReadOnlyNotice,
  Select,
  Skeleton,
  Tabs,
} from "@/components/itam/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 50;
type OrgTab = "departments" | "locations" | "table" | "people";
type TableKindFilter = "ALL" | "DEPARTMENT" | "LOCATION";
type Editing =
  | { type: "unit"; record?: OrgUnit; defaultParentId?: string; defaultKind?: OrgKind }
  | { type: "person"; record?: Person }
  | null;

function isOrgTab(value: string | null): value is OrgTab {
  return value === "departments" || value === "locations" || value === "table" || value === "people";
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function OrganizationPage() {
  const user = useUser();
  const [tab, setTabState] = useState<OrgTab>("departments");
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [unitSearch, setUnitSearch] = useState("");
  const [tableKind, setTableKind] = useState<TableKindFilter>("ALL");
  const [filters, setFilters] = useState({ search: "", departmentId: "", locationId: "" });
  const [page, setPage] = useState(1);

  // Restore selected tab from query string on mount without causing SSR mismatch.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("tab");
    if (isOrgTab(param) && param !== "departments") {
      requestAnimationFrame(() => setTabState(param));
    }
  }, []);

  const setTab = useCallback((next: OrgTab) => {
    setTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.toString());
  }, []);

  const org = useResource<OrgData>("/api/organization");
  const people = useResource<Person[]>(
    `/api/people${buildQuery({ ...filters, page, pageSize: PAGE_SIZE })}`,
  );
  const allPeople = useResource<Person[]>("/api/people?pageSize=1");

  const canEdit = canEditItam(user?.role);
  const units = useMemo(() => org.data?.items ?? [], [org.data]);
  const byId = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units]);
  const count = (kind: OrgUnit["kind"]) =>
    org.data ? units.filter((unit) => unit.kind === kind).length : undefined;
  const peopleTotal = allPeople.data ? Number(allPeople.meta.total ?? 0) : undefined;

  const departmentTree = useMemo(
    () => buildFilteredOrgTree(units, "DEPARTMENT"),
    [units],
  );
  const locationTree = useMemo(
    () => buildFilteredOrgTree(units, "LOCATION"),
    [units],
  );

  const filteredTableRows = useMemo(() => {
    const sourceTree =
      tableKind === "DEPARTMENT"
        ? departmentTree
        : tableKind === "LOCATION"
          ? locationTree
          : org.data?.tree ?? [];
    const flat = flattenTree(sourceTree);
    const needle = unitSearch.trim().toLowerCase();
    if (!needle) return flat;
    return flat.filter(
      ({ node }) =>
        node.name.toLowerCase().includes(needle) ||
        node.code.toLowerCase().includes(needle) ||
        (node.supportTeam?.toLowerCase().includes(needle) ?? false),
    );
  }, [org.data, tableKind, departmentTree, locationTree, unitSearch]);

  const reload = () => {
    org.reload();
    people.reload();
    allPeople.reload();
  };
  const update = (patch: Partial<typeof filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };
  const unitOptions = (kind: OrgUnit["kind"]) =>
    units
      .filter((unit) => unit.kind === kind)
      .map((unit) => ({ value: unit.id, label: unit.name }));

  const addLabel =
    tab === "people"
      ? "Add person"
      : tab === "departments"
        ? "Add department"
        : tab === "locations"
          ? "Add location"
          : "Add unit";

  const add = () => {
    if (tab === "people") {
      setEditing({ type: "person" });
    } else if (tab === "locations") {
      setEditing({ type: "unit", defaultKind: "LOCATION" });
    } else if (tab === "departments") {
      setEditing({ type: "unit", defaultKind: "DEPARTMENT" });
    } else {
      setEditing({ type: "unit" });
    }
  };

  async function remove(url: string, label: string) {
    if (await confirmDelete(url, label)) reload();
  }

  const handleSwitchTabAndSelect = useCallback(
    (mode: OrgChartFilter, unitId: string) => {
      setPendingSelectId(unitId);
      setTab(mode === "LOCATION" ? "locations" : "departments");
    },
    [setTab],
  );

  const handleViewMembers = useCallback(
    (unit: OrgUnit) => {
      setFilters({
        search: "",
        departmentId: unit.kind === "DEPARTMENT" ? unit.id : "",
        locationId: unit.kind === "LOCATION" ? unit.id : "",
      });
      setPage(1);
      setTab("people");
    },
    [setTab],
  );

  const tabs = [
    {
      id: "departments" as const,
      label: "Departments",
      icon: <Layers size={14} />,
      count: count("DEPARTMENT"),
    },
    {
      id: "locations" as const,
      label: "Locations",
      icon: <MapPin size={14} />,
      count: count("LOCATION"),
    },
    {
      id: "table" as const,
      label: "Structure Table",
      icon: <ListTree size={14} />,
    },
    {
      id: "people" as const,
      label: "People",
      icon: <Users size={14} />,
      count: peopleTotal,
    },
  ];

  const actions = (
    edit: () => void,
    url: string,
    label: string,
    onAddChild?: () => void,
  ) =>
    canEdit && (
      <div className="flex justify-end gap-1.5">
        {onAddChild && (
          <Button
            onClick={onAddChild}
            size="sm"
            title="Add child unit"
            type="button"
            variant="ghost"
          >
            <Plus size={14} />
            Child
          </Button>
        )}
        <Button onClick={edit} size="sm" type="button" variant="outline">
          Edit
        </Button>
        <Button onClick={() => void remove(url, label)} size="sm" type="button" variant="ghost">
          Delete
        </Button>
      </div>
    );

  const renderChart = (mode: OrgChartFilter, tree: typeof departmentTree) => {
    if (org.error) return <ErrorNotice error={org.error} onRetry={org.reload} />;
    if (!org.data) return <Skeleton rows={6} />;
    if (tree.length === 0) {
      return (
        <EmptyState
          description={
            mode === "LOCATION"
              ? "Add campus or floor locations to organize physical assets."
              : "Add departments to organize teams, ownership and support units."
          }
          title={mode === "LOCATION" ? "No locations yet" : "No departments yet"}
        >
          {canEdit && (
            <Button onClick={add} type="button">
              <Plus size={16} />
              {mode === "LOCATION" ? "Add location" : "Add department"}
            </Button>
          )}
        </EmptyState>
      );
    }
    return (
      <OrgChartCanvas
        canEdit={canEdit}
        chartMode={mode}
        initialSelectedId={pendingSelectId}
        key={mode}
        onAddChild={(parentId) =>
          setEditing({ type: "unit", defaultParentId: parentId, defaultKind: mode })
        }
        onDelete={(unit) =>
          void remove(`/api/organization/${unit.id}`, `unit ${unit.name}`)
        }
        onEdit={(unit) => setEditing({ type: "unit", record: unit })}
        onInitialSelectedConsumed={() => setPendingSelectId(null)}
        onSwitchTabAndSelect={handleSwitchTabAndSelect}
        onViewMembers={handleViewMembers}
        units={units}
      />
    );
  };

  return (
    <AppShell>
      <div className="space-y-3.5 overflow-x-clip">
        {/* A. Compact Page Header */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#59cbe8]">
              IT Assets &amp; CMDB
            </p>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
              Organization
            </h1>
          </div>
          {canEdit && (
            <Button className="min-h-10 shrink-0" onClick={add} size="sm" type="button">
              <Plus size={15} />
              {addLabel}
            </Button>
          )}
        </header>

        {user && !canEdit && <ReadOnlyNotice />}

        {/* B. Compact Single-Row Statistics Bar */}
        <div
          aria-label="Organization summary"
          className="grid grid-cols-2 divide-y divide-[var(--org-border-subtle)] overflow-hidden rounded-xl border border-[var(--org-border-subtle)] bg-[#0f1a29]/90 sm:flex sm:flex-wrap sm:items-center sm:divide-x sm:divide-y-0"
        >
          <StatItem
            icon={<Building2 size={14} />}
            label="Organizations"
            onClick={() => setTab("table")}
            value={count("ORGANIZATION")}
          />
          <StatItem
            active={tab === "departments"}
            icon={<Layers size={14} />}
            label="Departments"
            onClick={() => setTab("departments")}
            value={count("DEPARTMENT")}
          />
          <StatItem
            active={tab === "locations"}
            icon={<MapPin size={14} />}
            label="Locations"
            onClick={() => setTab("locations")}
            value={count("LOCATION")}
          />
          <StatItem
            active={tab === "people"}
            icon={<Users size={14} />}
            label="People"
            onClick={() => setTab("people")}
            value={peopleTotal}
          />
        </div>

        {/* C. Tab Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <Tabs active={tab} onChange={setTab} tabs={tabs} />
          {tab === "table" && (
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <div className="inline-flex rounded-lg border border-border bg-[#0c1522]/85 p-0.5 text-xs">
                {(
                  [
                    ["ALL", "All"],
                    ["DEPARTMENT", "Departments"],
                    ["LOCATION", "Locations"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1.5 font-medium transition-colors",
                      tableKind === value
                        ? "bg-[#2885f1] text-white"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    key={value}
                    onClick={() => setTableKind(value)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  size={15}
                />
                <input
                  aria-label="Filter units"
                  className={`${inputClass} pl-9`}
                  onChange={(event) => setUnitSearch(event.target.value)}
                  placeholder="Filter unit, code, team…"
                  type="search"
                  value={unitSearch}
                />
              </div>
            </div>
          )}
        </div>

        {/* D. Canvas-First Workspace / Table / People */}
        {tab === "departments" ? (
          renderChart("DEPARTMENT", departmentTree)
        ) : tab === "locations" ? (
          renderChart("LOCATION", locationTree)
        ) : tab === "table" ? (
          org.error ? (
            <ErrorNotice error={org.error} onRetry={org.reload} />
          ) : !org.data ? (
            <Skeleton />
          ) : filteredTableRows.length === 0 ? (
            <EmptyState
              description={
                unitSearch.trim()
                  ? "Try clearing the filter to view all units."
                  : "Units group people and assets by organization, location and department."
              }
              title={unitSearch.trim() ? "No units match this filter" : "No organization units yet"}
            >
              {unitSearch.trim() ? (
                <Button onClick={() => setUnitSearch("")} type="button" variant="outline">
                  Clear filter
                </Button>
              ) : (
                canEdit && (
                  <Button onClick={add} type="button">
                    Create your first organization
                  </Button>
                )
              )}
            </EmptyState>
          ) : (
            <DataTable
              headers={[
                "Unit",
                "Type",
                "Parent",
                "Support team",
                "Assets",
                "People",
                "Devices active / offline",
                "",
              ]}
            >
              {filteredTableRows.map(({ node, depth }) => (
                <tr key={node.id}>
                  <td style={{ paddingLeft: `${0.9 + depth * 1.4}rem` }}>
                    <div className="flex items-center gap-2">
                      {depth > 0 && (
                        <span
                          aria-hidden="true"
                          className="h-4 w-2.5 shrink-0 rounded-bl border-b border-l border-[#59cbe8]/35"
                        />
                      )}
                      <div className="min-w-0">
                        <strong className="font-display font-semibold text-foreground">
                          {node.name}
                        </strong>
                        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#abe3fe]/85">
                            {node.code}
                          </span>
                          {node.description && (
                            <span className="max-w-xs truncate">{node.description}</span>
                          )}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <Badge
                      tone={
                        node.kind === "ORGANIZATION"
                          ? "blue"
                          : node.kind === "LOCATION"
                            ? "violet"
                            : "gray"
                      }
                    >
                      {humanize(node.kind)}
                    </Badge>
                  </td>
                  <td className="text-muted-foreground">
                    {(node.parentId && byId.get(node.parentId)?.name) || "—"}
                  </td>
                  <td className="text-muted-foreground">{node.supportTeam ?? "—"}</td>
                  {(["assetCount", "personCount"] as const).map((key) => (
                    <td className="tabular-nums" key={key}>
                      <span className="font-medium text-foreground">{node[key]}</span>
                      {node.subtree[key] !== node[key] && (
                        <span className="block text-xs text-muted-foreground">
                          {node.subtree[key]} incl. sub-units
                        </span>
                      )}
                    </td>
                  ))}
                  <td className="tabular-nums">
                    <span className="text-emerald-300">{node.activeDeviceCount}</span>
                    <span className="mx-1 text-muted-foreground/50">/</span>
                    <span
                      className={
                        node.offlineDeviceCount
                          ? "text-rose-300"
                          : "text-muted-foreground"
                      }
                    >
                      {node.offlineDeviceCount}
                    </span>
                  </td>
                  <td>
                    {actions(
                      () => setEditing({ type: "unit", record: node }),
                      `/api/organization/${node.id}`,
                      `unit ${node.name}`,
                      () =>
                        setEditing({
                          type: "unit",
                          defaultParentId: node.id,
                          defaultKind: node.kind === "LOCATION" ? "LOCATION" : "DEPARTMENT",
                        }),
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          )
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  size={15}
                />
                <input
                  aria-label="Search people"
                  className={`${inputClass} pl-9`}
                  maxLength={200}
                  onChange={(event) => update({ search: event.target.value })}
                  placeholder="Search name, email, employee code…"
                  type="search"
                  value={filters.search}
                />
              </div>
              <Select
                aria-label="Department"
                empty="All departments"
                onChange={(event) => update({ departmentId: event.target.value })}
                options={unitOptions("DEPARTMENT")}
                value={filters.departmentId}
              />
              <Select
                aria-label="Location"
                empty="All locations"
                onChange={(event) => update({ locationId: event.target.value })}
                options={unitOptions("LOCATION")}
                value={filters.locationId}
              />
            </div>
            {people.error ? (
              <ErrorNotice error={people.error} onRetry={people.reload} />
            ) : people.loading || !people.data ? (
              <Skeleton />
            ) : people.data.length === 0 ? (
              <EmptyState
                description={
                  Object.values(filters).some(Boolean)
                    ? "No team members match the current search or filter."
                    : "Add staff members to assign hardware assets and link departments."
                }
                title={
                  Object.values(filters).some(Boolean)
                    ? "No people match these filters"
                    : "No people yet"
                }
              >
                {canEdit && (
                  <Button onClick={add} type="button">
                    <Plus size={16} />
                    Add person
                  </Button>
                )}
              </EmptyState>
            ) : (
              <>
                <DataTable
                  headers={[
                    "Name",
                    "Email",
                    "Employee code",
                    "Title",
                    "Department",
                    "Location",
                    "Assets",
                    "",
                  ]}
                >
                  {people.data.map((person) => (
                    <tr key={person.id}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#2885f1]/30 bg-[#0047af]/35 font-display text-xs font-semibold text-[#6ce0ff]"
                          >
                            {initials(person.fullName)}
                          </span>
                          <div className="min-w-0">
                            <strong className="font-medium text-foreground">
                              {person.fullName}
                            </strong>
                            {!person.isActive && (
                              <span className="ml-2">
                                <Badge>Inactive</Badge>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="text-muted-foreground">{person.email}</td>
                      <td>
                        {person.employeeCode ? (
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-xs text-[#abe3fe]/85">
                            {person.employeeCode}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{person.title ?? "—"}</td>
                      <td>{person.department?.name ?? "—"}</td>
                      <td>{person.location?.name ?? "—"}</td>
                      <td className="tabular-nums font-medium">{person._count.assets}</td>
                      <td>
                        {actions(
                          () => setEditing({ type: "person", record: person }),
                          `/api/people/${person.id}`,
                          person.fullName,
                        )}
                      </td>
                    </tr>
                  ))}
                </DataTable>
                <Pager
                  onChange={setPage}
                  page={page}
                  pageSize={PAGE_SIZE}
                  total={Number(people.meta.total ?? 0)}
                />
              </>
            )}
          </div>
        )}
      </div>
      {editing && (
        <EntityFormModal
          {...editing}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
    </AppShell>
  );
}

function StatItem({
  label,
  value,
  icon,
  active,
  onClick,
}: {
  label: string;
  value: number | undefined;
  icon: React.ReactNode;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={cn(
        "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-white/[0.03] sm:justify-start",
        active && "bg-[#2885f1]/10",
      )}
      onClick={onClick}
      type="button"
    >
      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className={cn("shrink-0", active ? "text-[#59cbe8]" : "opacity-75")}>{icon}</span>
        <span className="truncate font-medium">{label}</span>
      </span>
      <span
        className={cn(
          "font-display text-lg font-semibold tabular-nums leading-none sm:ml-auto",
          active ? "text-white" : "text-foreground",
        )}
      >
        {value ?? "—"}
      </span>
    </button>
  );
}
