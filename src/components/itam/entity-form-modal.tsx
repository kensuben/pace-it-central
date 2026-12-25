"use client";

import { useResource } from "./api";
import { humanize, ORG_KINDS, toPayload } from "./format";
import type { OrgData, OrgKind, OrgUnit, Person } from "./types";
import { ErrorNotice, Field, FormModal, inputClass, Select, textareaClass, useFields } from "./ui";

type Props = { onClose: () => void; onSaved: () => void } & (
  | { type: "unit"; record?: OrgUnit; defaultParentId?: string; defaultKind?: OrgKind }
  | { type: "person"; record?: Person }
);

/** Create/edit form for an organization unit or a person. */
export function EntityFormModal(props: Props) {
  return props.type === "unit"
    ? <UnitForm defaultKind={props.defaultKind} defaultParentId={props.defaultParentId} onClose={props.onClose} onSaved={props.onSaved} unit={props.record} />
    : <PersonForm onClose={props.onClose} onSaved={props.onSaved} person={props.record} />;
}

/** The unit itself and its descendants cannot become its parent. */
function descendants(units: OrgUnit[], rootId: string): Set<string> {
  const found = new Set([rootId]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const unit of units) if (unit.parentId && found.has(unit.parentId)) found.add(unit.id);
  }
  return found;
}

function UnitForm({ unit, defaultParentId, defaultKind, onClose, onSaved }: { unit?: OrgUnit; defaultParentId?: string; defaultKind?: OrgKind; onClose: () => void; onSaved: () => void }) {
  const org = useResource<OrgData>("/api/organization");
  const { values, bind } = useFields(() => ({
    code: unit?.code ?? "",
    name: unit?.name ?? "",
    kind: unit?.kind ?? defaultKind ?? "DEPARTMENT",
    parentId: unit?.parentId ?? defaultParentId ?? "",
    supportTeam: unit?.supportTeam ?? "",
    description: unit?.description ?? "",
  }));
  const units = org.data?.items ?? [];
  const excluded = unit ? descendants(units, unit.id) : new Set<string>();

  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => ({ url: unit ? `/api/organization/${unit.id}` : "/api/organization", method: unit ? "PATCH" : "POST", body: toPayload(values) })}
      title={unit ? "Edit unit" : "Add organization unit"}
    >
      {org.error && <div className="sm:col-span-2"><ErrorNotice error={org.error} /></div>}
      <Field label="Code *"><input className={inputClass} maxLength={64} required {...bind("code")} /></Field>
      <Field label="Name *"><input className={inputClass} maxLength={200} required {...bind("name")} /></Field>
      <Field label="Type"><Select options={ORG_KINDS.map((value) => ({ value, label: humanize(value) }))} {...bind("kind")} /></Field>
      <Field label="Parent unit">
        <Select empty="No parent" options={units.filter((item) => !excluded.has(item.id)).map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))} {...bind("parentId")} />
      </Field>
      <Field label="Support team" wide><input className={inputClass} maxLength={200} {...bind("supportTeam")} /></Field>
      <Field label="Description" wide><textarea className={textareaClass} maxLength={2000} {...bind("description")} /></Field>
    </FormModal>
  );
}

function PersonForm({ person, onClose, onSaved }: { person?: Person; onClose: () => void; onSaved: () => void }) {
  const org = useResource<OrgData>("/api/organization");
  const { values, bind } = useFields(() => ({
    fullName: person?.fullName ?? "",
    email: person?.email ?? "",
    employeeCode: person?.employeeCode ?? "",
    phone: person?.phone ?? "",
    title: person?.title ?? "",
    departmentId: person?.departmentId ?? "",
    locationId: person?.locationId ?? "",
    isActive: String(person?.isActive ?? true),
  }));
  const options = (kind: OrgUnit["kind"]) =>
    (org.data?.items ?? []).filter((unit) => unit.kind === kind).map((unit) => ({ value: unit.id, label: `${unit.code} · ${unit.name}` }));

  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => ({
        url: person ? `/api/people/${person.id}` : "/api/people",
        method: person ? "PATCH" : "POST",
        body: { ...toPayload(values), isActive: values.isActive === "true" },
      })}
      title={person ? "Edit person" : "Add person"}
    >
      {org.error && <div className="sm:col-span-2"><ErrorNotice error={org.error} /></div>}
      <Field label="Full name *"><input className={inputClass} maxLength={200} required {...bind("fullName")} /></Field>
      <Field label="Email *"><input className={inputClass} maxLength={254} required type="email" {...bind("email")} /></Field>
      <Field label="Employee code"><input className={inputClass} maxLength={64} {...bind("employeeCode")} /></Field>
      <Field label="Phone"><input className={inputClass} maxLength={64} {...bind("phone")} /></Field>
      <Field label="Title"><input className={inputClass} maxLength={200} {...bind("title")} /></Field>
      <Field label="Status"><Select options={[{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }]} {...bind("isActive")} /></Field>
      <Field label="Department"><Select empty="None" options={options("DEPARTMENT")} {...bind("departmentId")} /></Field>
      <Field label="Location"><Select empty="None" options={options("LOCATION")} {...bind("locationId")} /></Field>
    </FormModal>
  );
}
