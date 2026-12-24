"use client";

import { useResource } from "./api";
import { CONTRACT_KINDS, humanize, toDateInput, toPayload } from "./format";
import type { Contract, License, OrgData } from "./types";
import { Field, FormModal, inputClass, Select, textareaClass, useFields } from "./ui";

type ModalProps = { onClose: () => void; onSaved: () => void };

export function ContractFormModal({ contract, onClose, onSaved }: ModalProps & { contract?: Contract }) {
  const org = useResource<OrgData>("/api/organization");
  const { values, bind } = useFields(() => ({
    contractNumber: contract?.contractNumber ?? "",
    title: contract?.title ?? "",
    vendorName: contract?.vendorName ?? "",
    kind: contract?.kind ?? "MAINTENANCE",
    startDate: toDateInput(contract?.startDate),
    endDate: toDateInput(contract?.endDate),
    costVnd: contract?.costVnd?.toString() ?? "",
    orgUnitId: contract?.orgUnitId ?? "",
    notes: contract?.notes ?? "",
  }));
  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => ({
        url: contract ? `/api/contracts/${contract.id}?type=contract` : "/api/contracts",
        method: contract ? "PATCH" : "POST",
        body: { ...toPayload(values, { numeric: ["costVnd"] }), ...(contract ? {} : { type: "contract" }) },
      })}
      title={contract ? "Edit contract" : "Add contract"}
    >
      <Field label="Contract number *"><input className={inputClass} maxLength={64} required {...bind("contractNumber")} /></Field>
      <Field label="Title *"><input className={inputClass} maxLength={200} required {...bind("title")} /></Field>
      <Field label="Vendor *"><input className={inputClass} maxLength={200} required {...bind("vendorName")} /></Field>
      <Field label="Type"><Select options={CONTRACT_KINDS.map((value) => ({ value, label: humanize(value) }))} {...bind("kind")} /></Field>
      <Field label="Start date *"><input className={inputClass} required type="date" {...bind("startDate")} /></Field>
      <Field label="End date *"><input className={inputClass} min={values.startDate} required type="date" {...bind("endDate")} /></Field>
      <Field label="Cost (VND)"><input className={inputClass} min={0} step="any" type="number" {...bind("costVnd")} /></Field>
      <Field label="Department / organization">
        <Select empty="None" options={(org.data?.items ?? []).filter((unit) => unit.kind !== "LOCATION").map((unit) => ({ value: unit.id, label: `${unit.code} · ${unit.name}` }))} {...bind("orgUnitId")} />
      </Field>
      <Field label="Notes" wide><textarea className={textareaClass} maxLength={4000} {...bind("notes")} /></Field>
    </FormModal>
  );
}

export function LicenseFormModal({ license, contracts, onClose, onSaved }: ModalProps & { license?: License; contracts: Contract[] }) {
  const { values, bind } = useFields(() => ({
    name: license?.name ?? "",
    vendor: license?.vendor ?? "",
    // Write-only: the stored key is never sent to the browser.
    licenseKey: "",
    seatsTotal: String(license?.seatsTotal ?? 1),
    seatsUsed: String(license?.seatsUsed ?? 0),
    expiryDate: toDateInput(license?.expiryDate),
    costVnd: license?.costVnd?.toString() ?? "",
    contractId: license?.contractId ?? "",
  }));
  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => ({
        url: license ? `/api/contracts/${license.id}?type=license` : "/api/contracts",
        method: license ? "PATCH" : "POST",
        body: {
          ...toPayload(values, { numeric: ["seatsTotal", "seatsUsed", "costVnd"], omitBlank: ["licenseKey", "seatsTotal", "seatsUsed"] }),
          ...(license ? {} : { type: "license" }),
        },
      })}
      title={license ? "Edit license" : "Add software license"}
    >
      <Field label="Software *"><input className={inputClass} maxLength={200} required {...bind("name")} /></Field>
      <Field label="Vendor *"><input className={inputClass} maxLength={200} required {...bind("vendor")} /></Field>
      <Field label="Seats total"><input className={inputClass} min={0} type="number" {...bind("seatsTotal")} /></Field>
      <Field label="Seats used"><input className={inputClass} max={values.seatsTotal || undefined} min={0} type="number" {...bind("seatsUsed")} /></Field>
      <Field label="Expiry date"><input className={inputClass} type="date" {...bind("expiryDate")} /></Field>
      <Field label="Cost (VND)"><input className={inputClass} min={0} step="any" type="number" {...bind("costVnd")} /></Field>
      <Field label="Contract">
        <Select empty="None" options={contracts.map((item) => ({ value: item.id, label: `${item.contractNumber} · ${item.title}` }))} {...bind("contractId")} />
      </Field>
      <Field label={license?.licenseKeyConfigured ? "License key (blank keeps current)" : "License key"}>
        <input autoComplete="off" className={inputClass} maxLength={2000} type="password" {...bind("licenseKey")} />
      </Field>
    </FormModal>
  );
}
