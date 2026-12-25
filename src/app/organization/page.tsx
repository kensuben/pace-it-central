"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { confirmDelete } from "@/components/itam/delete";
import { EntityFormModal } from "@/components/itam/entity-form-modal";
import { buildQuery, canEditItam, flattenTree, humanize } from "@/components/itam/format";
import { Badge } from "@/components/itam/status-badges";
import type { OrgData, OrgUnit, Person } from "@/components/itam/types";
import { DataTable, EmptyState, ErrorNotice, inputClass, KpiStrip, PageHeader, Pager, ReadOnlyNotice, Select, Skeleton, Tabs } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";

const TABS = [{ id: "structure", label: "Structure" }, { id: "people", label: "People" }] as const;
const PAGE_SIZE = 50;
type Editing = { type: "unit"; record?: OrgUnit } | { type: "person"; record?: Person } | null;

export default function OrganizationPage() {
  const user = useUser();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("structure");
  const [editing, setEditing] = useState<Editing>(null);
  const [filters, setFilters] = useState({ search: "", departmentId: "", locationId: "" });
  const [page, setPage] = useState(1);
  const org = useResource<OrgData>("/api/organization");
  const people = useResource<Person[]>(`/api/people${buildQuery({ ...filters, page, pageSize: PAGE_SIZE })}`);
  // Unfiltered total for the KPI card.
  const allPeople = useResource<Person[]>("/api/people?pageSize=1");
  const canEdit = canEditItam(user?.role);
  const units = org.data?.items ?? [];
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const count = (kind: OrgUnit["kind"]) => (org.data ? units.filter((unit) => unit.kind === kind).length : undefined);

  const reload = () => { org.reload(); people.reload(); allPeople.reload(); };
  const update = (patch: Partial<typeof filters>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };
  const unitOptions = (kind: OrgUnit["kind"]) => units.filter((unit) => unit.kind === kind).map((unit) => ({ value: unit.id, label: unit.name }));
  const add = () => setEditing({ type: tab === "structure" ? "unit" : "person" });

  async function remove(url: string, label: string) {
    if (await confirmDelete(url, label)) reload();
  }

  const actions = (edit: () => void, url: string, label: string) =>
    canEdit && (
      <div className="flex justify-end gap-2">
        <Button onClick={edit} size="sm" type="button" variant="outline">Edit</Button>
        <Button onClick={() => void remove(url, label)} size="sm" type="button" variant="ghost">Delete</Button>
      </div>
    );

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader description="Organizations, locations, departments and the people in them." title="Organization">
          {canEdit && <Button onClick={add} type="button"><Plus size={16} />{tab === "structure" ? "Add unit" : "Add person"}</Button>}
        </PageHeader>
        {user && !canEdit && <ReadOnlyNotice />}
        <KpiStrip items={[
          { label: "Organizations", value: count("ORGANIZATION") },
          { label: "Locations", value: count("LOCATION") },
          { label: "Departments", value: count("DEPARTMENT") },
          { label: "People", value: allPeople.data ? Number(allPeople.meta.total ?? 0) : undefined },
        ]} />
        <Tabs active={tab} onChange={setTab} tabs={TABS} />

        {tab === "structure" ? (
          org.error ? <ErrorNotice error={org.error} onRetry={org.reload} />
          : !org.data ? <Skeleton />
          : units.length === 0 ? (
            <EmptyState description="Units group people and assets by organization, location and department." title="No organization units yet">
              {canEdit && <Button onClick={add} type="button">Create your first organization</Button>}
            </EmptyState>
          ) : (
            <DataTable headers={["Unit", "Type", "Parent", "Support team", "Assets", "People", "Devices active / offline", ""]}>
              {flattenTree(org.data.tree).map(({ node, depth }) => (
                <tr key={node.id}>
                  <td style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
                    <strong>{node.name}</strong><span className="block text-xs text-muted-foreground">{node.code}{node.description ? ` · ${node.description}` : ""}</span>
                  </td>
                  <td><Badge tone={node.kind === "ORGANIZATION" ? "green" : node.kind === "LOCATION" ? "blue" : "violet"}>{humanize(node.kind)}</Badge></td>
                  <td>{(node.parentId && byId.get(node.parentId)?.name) || "—"}</td>
                  <td>{node.supportTeam ?? "—"}</td>
                  {(["assetCount", "personCount"] as const).map((key) => (
                    <td className="tabular-nums" key={key}>
                      {node[key]}
                      {node.subtree[key] !== node[key] && <span className="block text-xs text-muted-foreground">{node.subtree[key]} incl. sub-units</span>}
                    </td>
                  ))}
                  <td className="tabular-nums"><span className="text-emerald-300">{node.activeDeviceCount}</span> / <span className={node.offlineDeviceCount ? "text-red-300" : undefined}>{node.offlineDeviceCount}</span></td>
                  <td>{actions(() => setEditing({ type: "unit", record: node }), `/api/organization/${node.id}`, `unit ${node.name}`)}</td>
                </tr>
              ))}
            </DataTable>
          )
        ) : (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-3">
              <input aria-label="Search people" className={inputClass} maxLength={200} onChange={(event) => update({ search: event.target.value })} placeholder="Search name, email, employee code…" type="search" value={filters.search} />
              <Select aria-label="Department" empty="All departments" onChange={(event) => update({ departmentId: event.target.value })} options={unitOptions("DEPARTMENT")} value={filters.departmentId} />
              <Select aria-label="Location" empty="All locations" onChange={(event) => update({ locationId: event.target.value })} options={unitOptions("LOCATION")} value={filters.locationId} />
            </div>
            {people.error ? <ErrorNotice error={people.error} onRetry={people.reload} />
              : people.loading || !people.data ? <Skeleton />
              : people.data.length === 0 ? (
                <EmptyState title={Object.values(filters).some(Boolean) ? "No people match these filters" : "No people yet"}>
                  {canEdit && <Button onClick={add} type="button">Add person</Button>}
                </EmptyState>
              ) : (
                <>
                  <DataTable headers={["Name", "Email", "Employee code", "Title", "Department", "Location", "Assets", ""]}>
                    {people.data.map((person) => (
                      <tr key={person.id}>
                        <td><strong>{person.fullName}</strong>{!person.isActive && <span className="ml-2"><Badge>Inactive</Badge></span>}</td>
                        <td>{person.email}</td>
                        <td>{person.employeeCode ?? "—"}</td>
                        <td>{person.title ?? "—"}</td>
                        <td>{person.department?.name ?? "—"}</td>
                        <td>{person.location?.name ?? "—"}</td>
                        <td className="tabular-nums">{person._count.assets}</td>
                        <td>{actions(() => setEditing({ type: "person", record: person }), `/api/people/${person.id}`, person.fullName)}</td>
                      </tr>
                    ))}
                  </DataTable>
                  <Pager onChange={setPage} page={page} pageSize={PAGE_SIZE} total={Number(people.meta.total ?? 0)} />
                </>
              )}
          </div>
        )}
      </div>
      {editing && <EntityFormModal {...editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </AppShell>
  );
}
