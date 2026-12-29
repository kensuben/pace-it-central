"use client";

import { AlertTriangle, Download, FileSignature, KeyRound, Plus, ShieldAlert, Wallet } from "lucide-react";
import { useMemo, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { ContractFormModal, LicenseFormModal } from "@/components/itam/contract-form-modals";
import { confirmDelete } from "@/components/itam/delete";
import { canEditItam, formatDate, formatVnd, humanize, seatUsagePercent } from "@/components/itam/format";
import { Badge, ExpiryBadge } from "@/components/itam/status-badges";
import type { Contract, License } from "@/components/itam/types";
import { DataTable, EmptyState, ErrorNotice, inputClass, KpiStrip, PageHeader, ReadOnlyNotice, Skeleton, Tabs } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";

type Editing = { type: "contract"; record?: Contract } | { type: "license"; record?: License } | null;

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const content = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
  const blob = new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function isPast(date?: string | null): boolean {
  if (!date) return false;
  const d = new Date(date);
  return !Number.isNaN(d.getTime()) && d.getTime() < Date.now();
}

export default function ContractsPage() {
  const user = useUser();
  const resource = useResource<{ contracts: Contract[]; licenses: License[] }>("/api/contracts");
  const [tab, setTab] = useState<"contracts" | "licenses">("contracts");
  const [search, setSearch] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const canEdit = canEditItam(user?.role);
  const contracts = useMemo(() => resource.data?.contracts ?? [], [resource.data?.contracts]);
  const licenses = useMemo(() => resource.data?.licenses ?? [], [resource.data?.licenses]);

  const kpis = useMemo(() => {
    const expiredCount = contracts.filter((c) => isPast(c.endDate)).length;
    const expiringCount = contracts.filter((c) => c.expiringSoon && !isPast(c.endDate)).length;
    const totalCost =
      contracts.reduce((sum, c) => sum + (Number(c.costVnd) || 0), 0) +
      licenses.reduce((sum, l) => sum + (Number(l.costVnd) || 0), 0);
    const totalSeats = licenses.reduce((sum, l) => sum + (l.seatsTotal || 0), 0);
    const usedSeats = licenses.reduce((sum, l) => sum + (l.seatsUsed || 0), 0);
    return {
      activeCount: Math.max(0, contracts.length - expiredCount),
      expiringCount,
      expiredCount,
      totalCost,
      seatPct: totalSeats > 0 ? Math.round((usedSeats / totalSeats) * 100) : 0,
      seatHint: `${usedSeats} / ${totalSeats} seats`,
    };
  }, [contracts, licenses]);

  const needle = search.trim().toLowerCase();
  const visibleContracts = contracts.filter((c) => {
    if (attentionOnly && !c.expiringSoon && !isPast(c.endDate)) return false;
    if (!needle) return true;
    return [c.contractNumber, c.title, c.vendorName, c.orgUnit?.name ?? ""].some((v) =>
      v.toLowerCase().includes(needle),
    );
  });
  const visibleLicenses = licenses.filter((l) => {
    const pct = seatUsagePercent(l.seatsUsed, l.seatsTotal);
    const needsAttention = isPast(l.expiryDate) || pct >= 90;
    if (attentionOnly && !needsAttention) return false;
    if (!needle) return true;
    return [l.name, l.vendor, l.contract?.contractNumber ?? ""].some((v) =>
      v.toLowerCase().includes(needle),
    );
  });

  async function remove(type: "contract" | "license", id: string, label: string) {
    if (await confirmDelete(`/api/contracts/${id}?type=${type}`, label)) resource.reload();
  }

  function exportCsv() {
    if (tab === "contracts") {
      downloadCsv(
        "pace-contracts.csv",
        ["Contract Number", "Title", "Vendor", "Type", "Unit", "Start Date", "End Date", "Cost VND"],
        visibleContracts.map((c) => [
          c.contractNumber,
          c.title,
          c.vendorName,
          humanize(c.kind),
          c.orgUnit?.name ?? "",
          c.startDate ?? "",
          c.endDate ?? "",
          c.costVnd ?? "",
        ]),
      );
    } else {
      downloadCsv(
        "pace-licenses.csv",
        ["Software", "Vendor", "Seats Used", "Seats Total", "Expiry Date", "Cost VND", "Contract"],
        visibleLicenses.map((l) => [
          l.name,
          l.vendor,
          l.seatsUsed,
          l.seatsTotal,
          l.expiryDate ?? "",
          l.costVnd ?? "",
          l.contract?.contractNumber ?? "",
        ]),
      );
    }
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
          {resource.data && <Button onClick={exportCsv} type="button" variant="outline"><Download size={16} />Export CSV</Button>}
          {canEdit && <Button onClick={add} type="button"><Plus size={16} />{tab === "contracts" ? "Add contract" : "Add license"}</Button>}
        </PageHeader>
        {user && !canEdit && <ReadOnlyNotice />}

        <KpiStrip items={[
          { label: "Active contracts", value: resource.data ? kpis.activeCount : undefined, icon: <FileSignature size={17} />, tone: "blue" },
          { label: "Expiring (≤ 60d)", value: resource.data ? kpis.expiringCount : undefined, icon: <AlertTriangle size={17} />, tone: "amber" },
          { label: "Expired", value: resource.data ? kpis.expiredCount : undefined, icon: <ShieldAlert size={17} />, tone: "rose" },
          { label: "Total value", value: resource.data ? formatVnd(kpis.totalCost) : undefined, icon: <Wallet size={17} />, tone: "emerald" },
          { label: "License seat usage", value: resource.data ? `${kpis.seatPct}%` : undefined, hint: resource.data ? kpis.seatHint : undefined, icon: <KeyRound size={17} />, tone: "cyan" },
        ]} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: "contracts", label: "Contracts", icon: <FileSignature size={15} />, count: resource.data ? contracts.length : undefined },
              { id: "licenses", label: "Software Licenses", icon: <KeyRound size={15} />, count: resource.data ? licenses.length : undefined },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Search contracts or licenses"
              className={`${inputClass} h-9 w-64 text-xs`}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search number, vendor, title…"
              type="search"
              value={search}
            />
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <input
                checked={attentionOnly}
                onChange={(e) => setAttentionOnly(e.target.checked)}
                type="checkbox"
              />
              Needs attention only
            </label>
          </div>
        </div>

        {resource.error ? <ErrorNotice error={resource.error} onRetry={resource.reload} />
          : !resource.data ? <Skeleton />
          : tab === "contracts" ? (
            visibleContracts.length === 0 ? (
              <EmptyState title={contracts.length === 0 ? "No contracts yet" : "No contracts match this filter"}>
                {contracts.length === 0 && canEdit && <Button onClick={add} type="button">Add your first contract</Button>}
              </EmptyState>
            ) : (
              <DataTable headers={["Contract", "Vendor", "Type", "Unit", "Period", "Cost", "Status", ""]}>
                {visibleContracts.map((contract) => (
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
          ) : visibleLicenses.length === 0 ? (
            <EmptyState title={licenses.length === 0 ? "No software licenses yet" : "No licenses match this filter"}>
              {licenses.length === 0 && canEdit && <Button onClick={add} type="button">Add your first license</Button>}
            </EmptyState>
          ) : (
            <DataTable headers={["Software", "Vendor", "Seats", "Expiry", "Cost", "Contract", "License key", ""]}>
              {visibleLicenses.map((license) => {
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
