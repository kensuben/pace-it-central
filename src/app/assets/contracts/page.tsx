"use client";

import { FileSignature, KeyRound, Plus } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { ContractFormModal, LicenseFormModal } from "@/components/itam/contract-form-modals";
import { confirmDelete } from "@/components/itam/delete";
import { canEditItam, formatDate, formatVnd, humanize, seatUsagePercent } from "@/components/itam/format";
import { Badge, ExpiryBadge } from "@/components/itam/status-badges";
import type { Contract, License } from "@/components/itam/types";
import { DataTable, EmptyState, ErrorNotice, PageHeader, ReadOnlyNotice, Skeleton, Tabs } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";

type Editing = { type: "contract"; record?: Contract } | { type: "license"; record?: License } | null;

export default function ContractsPage() {
  const user = useUser();
  const resource = useResource<{ contracts: Contract[]; licenses: License[] }>("/api/contracts");
  const [tab, setTab] = useState<"contracts" | "licenses">("contracts");
  const [editing, setEditing] = useState<Editing>(null);
  const canEdit = canEditItam(user?.role);
  const { contracts = [], licenses = [] } = resource.data ?? {};

  async function remove(type: "contract" | "license", id: string, label: string) {
    if (await confirmDelete(`/api/contracts/${id}?type=${type}`, label)) resource.reload();
  }

  const actions = (edit: () => void, type: "contract" | "license", id: string, label: string) =>
    canEdit && (
      <div className="flex justify-end gap-2">
        <Button onClick={edit} size="sm" type="button" variant="outline">Edit</Button>
        <Button onClick={() => void remove(type, id, label)} size="sm" type="button" variant="ghost">Delete</Button>
      </div>
    );
  const add = () => setEditing({ type: tab === "contracts" ? "contract" : "license" });

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader back={{ href: "/assets", label: "Assets" }} description="Maintenance, warranty and lease contracts, plus software license seats." eyebrow="IT Assets & CMDB" title="Contracts & Licenses">
          {canEdit && <Button onClick={add} type="button"><Plus size={16} />{tab === "contracts" ? "Add contract" : "Add license"}</Button>}
        </PageHeader>
        {user && !canEdit && <ReadOnlyNotice />}
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: "contracts", label: "Contracts", icon: <FileSignature size={15} />, count: resource.data ? contracts.length : undefined },
            { id: "licenses", label: "Software Licenses", icon: <KeyRound size={15} />, count: resource.data ? licenses.length : undefined },
          ]}
        />

        {resource.error ? <ErrorNotice error={resource.error} onRetry={resource.reload} />
          : !resource.data ? <Skeleton />
          : tab === "contracts" ? (
            contracts.length === 0 ? (
              <EmptyState title="No contracts yet">{canEdit && <Button onClick={add} type="button">Add your first contract</Button>}</EmptyState>
            ) : (
              <DataTable headers={["Contract", "Vendor", "Type", "Unit", "Period", "Cost", "Status", ""]}>
                {contracts.map((contract) => (
                  <tr className={contract.expiringSoon ? "bg-amber-400/5" : undefined} key={contract.id}>
                    <td><strong>{contract.contractNumber}</strong><span className="block text-muted-foreground">{contract.title}</span></td>
                    <td>{contract.vendorName}</td>
                    <td>{humanize(contract.kind)}</td>
                    <td>{contract.orgUnit?.name ?? "—"}</td>
                    <td>{formatDate(contract.startDate)} – {formatDate(contract.endDate)}</td>
                    <td>{formatVnd(contract.costVnd)}</td>
                    <td><ExpiryBadge date={contract.endDate} /></td>
                    <td>{actions(() => setEditing({ type: "contract", record: contract }), "contract", contract.id, `contract ${contract.contractNumber}`)}</td>
                  </tr>
                ))}
              </DataTable>
            )
          ) : licenses.length === 0 ? (
            <EmptyState title="No software licenses yet">{canEdit && <Button onClick={add} type="button">Add your first license</Button>}</EmptyState>
          ) : (
            <DataTable headers={["Software", "Vendor", "Seats", "Expiry", "Cost", "Contract", "License key", ""]}>
              {licenses.map((license) => {
                const percent = seatUsagePercent(license.seatsUsed, license.seatsTotal);
                return (
                  <tr key={license.id}>
                    <td><strong>{license.name}</strong></td>
                    <td>{license.vendor}</td>
                    <td className="min-w-36">
                      <span className="tabular-nums">{license.seatsUsed} / {license.seatsTotal}</span>
                      <div aria-label={`${license.name} seat usage`} aria-valuemax={100} aria-valuemin={0} aria-valuenow={percent} className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="progressbar">
                        <div className={`h-full ${percent >= 100 ? "bg-amber-400" : "bg-primary"}`} style={{ width: `${percent}%` }} />
                      </div>
                    </td>
                    <td><span className="block">{formatDate(license.expiryDate)}</span><ExpiryBadge date={license.expiryDate} /></td>
                    <td>{formatVnd(license.costVnd)}</td>
                    <td>{license.contract?.contractNumber ?? "—"}</td>
                    <td>{license.licenseKeyConfigured ? <Badge tone="green">•••••• configured</Badge> : <Badge>Not set</Badge>}</td>
                    <td>{actions(() => setEditing({ type: "license", record: license }), "license", license.id, `license ${license.name}`)}</td>
                  </tr>
                );
              })}
            </DataTable>
          )}
      </div>
      {editing?.type === "contract" && <ContractFormModal contract={editing.record} onClose={() => setEditing(null)} onSaved={resource.reload} />}
      {editing?.type === "license" && <LicenseFormModal contracts={contracts} license={editing.record} onClose={() => setEditing(null)} onSaved={resource.reload} />}
    </AppShell>
  );
}
