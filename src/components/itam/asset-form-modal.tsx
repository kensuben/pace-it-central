"use client";

import { useResource } from "./api";
import { ASSET_CATEGORIES, ASSET_STATUSES, humanize, toDateInput, toPayload } from "./format";
import type { Asset, DeviceOption, OrgData, Person, ScenarioOption } from "./types";
import { ErrorNotice, Field, FormModal, inputClass, Select, textareaClass, useFields } from "./ui";

export function AssetFormModal({ asset, onClose, onSaved }: { asset?: Asset; onClose: () => void; onSaved: () => void }) {
  const org = useResource<OrgData>("/api/organization");
  const people = useResource<Person[]>("/api/people?pageSize=200");
  const devices = useResource<DeviceOption[]>("/api/inventory");
  const scenarios = useResource<ScenarioOption[]>("/api/scenarios");
  const { values, bind } = useFields(() => ({
    assetTag: asset?.assetTag ?? "",
    name: asset?.name ?? "",
    category: asset?.category ?? "",
    status: asset?.status ?? "IN_USE",
    serialNumber: asset?.serialNumber ?? "",
    manufacturer: asset?.manufacturer ?? "",
    modelName: asset?.modelName ?? "",
    deviceInstanceId: asset?.deviceInstanceId ?? "",
    ownerId: asset?.ownerId ?? "",
    orgUnitId: asset?.orgUnitId ?? "",
    locationId: asset?.locationId ?? "",
    purchaseDate: toDateInput(asset?.purchaseDate),
    warrantyExpiry: toDateInput(asset?.warrantyExpiry),
    purchaseCostVnd: asset?.purchaseCostVnd?.toString() ?? "",
    notes: asset?.notes ?? "",
  }));

  const units = org.data?.items ?? [];
  const unitOptions = (location: boolean) =>
    units.filter((unit) => (unit.kind === "LOCATION") === location).map((unit) => ({ value: unit.id, label: `${unit.code} · ${unit.name}` }));
  const scenarioNames = new Map(scenarios.data?.map((scenario) => [scenario.id, scenario.name]));
  const loadError = org.error ?? people.error ?? devices.error;

  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => ({
        url: asset ? `/api/assets/${asset.id}` : "/api/assets",
        method: asset ? "PATCH" : "POST",
        body: toPayload(values, { numeric: ["purchaseCostVnd"] }),
      })}
      title={asset ? "Edit asset" : "Add asset"}
    >
      {loadError && <div className="sm:col-span-2"><ErrorNotice error={`Some options could not be loaded: ${loadError.message}`} /></div>}
      <Field label="Asset tag *"><input className={inputClass} maxLength={64} required {...bind("assetTag")} /></Field>
      <Field label="Name *"><input className={inputClass} maxLength={200} required {...bind("name")} /></Field>
      <Field label="Category *">
        <input className={inputClass} list="asset-categories" maxLength={64} required {...bind("category")} />
        <datalist id="asset-categories">{ASSET_CATEGORIES.map((category) => <option key={category} value={category} />)}</datalist>
      </Field>
      <Field label="Status"><Select options={ASSET_STATUSES.map((value) => ({ value, label: humanize(value) }))} {...bind("status")} /></Field>
      <Field label="Serial number"><input className={inputClass} maxLength={128} {...bind("serialNumber")} /></Field>
      <Field label="Manufacturer"><input className={inputClass} maxLength={128} {...bind("manufacturer")} /></Field>
      <Field label="Model"><input className={inputClass} maxLength={128} {...bind("modelName")} /></Field>
      <Field label="Digital Twin device">
        <Select empty="Not linked" options={(devices.data ?? []).map((device) => ({ value: device.id, label: `${device.hostname} — ${scenarioNames.get(device.scenarioId) ?? device.displayName}` }))} {...bind("deviceInstanceId")} />
      </Field>
      <Field label="Owner">
        <Select empty="Unassigned" options={(people.data ?? []).map((person) => ({ value: person.id, label: `${person.fullName} (${person.email})` }))} {...bind("ownerId")} />
      </Field>
      <Field label="Department / organization"><Select empty="None" options={unitOptions(false)} {...bind("orgUnitId")} /></Field>
      <Field label="Location"><Select empty="None" options={unitOptions(true)} {...bind("locationId")} /></Field>
      <Field label="Purchase date"><input className={inputClass} type="date" {...bind("purchaseDate")} /></Field>
      <Field label="Warranty expiry"><input className={inputClass} type="date" {...bind("warrantyExpiry")} /></Field>
      <Field label="Purchase cost (VND)"><input className={inputClass} min={0} step="any" type="number" {...bind("purchaseCostVnd")} /></Field>
      <Field label="Notes" wide><textarea className={textareaClass} maxLength={4000} {...bind("notes")} /></Field>
    </FormModal>
  );
}
