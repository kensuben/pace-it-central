"use client";

import { CheckCircle2, Download, FileSignature, FileText, Laptop, Link2, Plug, Plus, ShieldAlert, Upload, UserX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { AssetFormModal } from "@/components/itam/asset-form-modal";
import { AssetImportModal } from "@/components/itam/asset-import-modal";
import { ASSET_CATEGORIES, ASSET_STATUSES, buildQuery, canEditItam, humanize, ITAM_SOURCES } from "@/components/itam/format";
import { AssetStatusBadge, Badge, ExpiryBadge, SourceBadge, WazuhBadge } from "@/components/itam/status-badges";
import type { Asset, AssetSummary, OrgData } from "@/components/itam/types";
import { DataTable, EmptyState, ErrorNotice, inputClass, KpiStrip, linkClass, PageHeader, Pager, ReadOnlyNotice, Select, Skeleton } from "@/components/itam/ui";
import { Button, buttonVariants } from "@/components/ui/button";

const PAGE_SIZE = 50;
const NO_FILTERS = { search: "", status: "", category: "", orgUnitId: "", externalSource: "", unassignedOnly: false };

export default function AssetsPage() {
  const user = useUser();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const assets = useResource<Asset[]>(`/api/assets${buildQuery({ ...filters, page, pageSize: PAGE_SIZE })}`);
  const org = useResource<OrgData>("/api/organization");
  const summary = assets.meta.summary as AssetSummary | undefined;
  const canEdit = canEditItam(user?.role);
  const filtered = Object.values(filters).some(Boolean);

  const update = (patch: Partial<typeof NO_FILTERS>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader description="Hardware inventory, ownership, warranty and Digital Twin links." eyebrow="IT Assets & CMDB" title="IT Assets">
          {canEdit && <Button onClick={() => setAdding(true)} type="button"><Plus size={16} />Add Asset</Button>}
          {canEdit && <Button onClick={() => setImporting(true)} type="button" variant="outline"><Upload size={16} />Import CSV</Button>}
          <a className={buttonVariants({ variant: "outline" })} download href={`/api/assets${buildQuery({ ...filters, format: "csv" })}`}><Download size={16} />Export CSV</a>
          <Link className={buttonVariants({ variant: "outline" })} href="/assets/contracts"><FileSignature size={16} />Contracts &amp; Licenses</Link>
          <Link className={buttonVariants({ variant: "outline" })} href="/soc/reports"><FileText size={16} />Executive Report</Link>
          {user?.role === "ADMIN" && <Link className={buttonVariants({ variant: "outline" })} href="/admin/integrations"><Plug size={16} />Sync GLPI / Jira</Link>}
        </PageHeader>
        {user && !canEdit && <ReadOnlyNotice />}
        <KpiStrip items={[
          { label: "Total assets", value: summary?.total, icon: <Laptop size={17} />, tone: "blue" },
          { label: "In use", value: summary?.inUse, icon: <CheckCircle2 size={17} />, tone: "emerald" },
          { label: "Warranty expiring (60d)", value: summary?.warrantyExpiringSoon, icon: <ShieldAlert size={17} />, tone: "amber" },
          { label: "Linked to Digital Twin", value: summary?.linkedToDigitalTwin, hint: summary ? `${summary.linkedToWazuh} with Wazuh agent` : undefined, icon: <Link2 size={17} />, tone: "cyan" },
          { label: "Unassigned", value: summary?.unassigned, icon: <UserX size={17} />, tone: "rose" },
        ]} />

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <input aria-label="Search assets" className={`${inputClass} lg:col-span-2`} maxLength={200} onChange={(event) => update({ search: event.target.value })} placeholder="Search tag, name, serial, owner…" type="search" value={filters.search} />
          <Select aria-label="Status" empty="All statuses" onChange={(event) => update({ status: event.target.value })} options={ASSET_STATUSES.map((value) => ({ value, label: humanize(value) }))} value={filters.status} />
          <input aria-label="Category" className={inputClass} list="category-filter" maxLength={64} onChange={(event) => update({ category: event.target.value })} placeholder="Category (exact)" value={filters.category} />
          <datalist id="category-filter">{ASSET_CATEGORIES.map((category) => <option key={category} value={category} />)}</datalist>
          <Select aria-label="Department or organization" empty="All units" onChange={(event) => update({ orgUnitId: event.target.value })} options={(org.data?.items ?? []).filter((unit) => unit.kind !== "LOCATION").map((unit) => ({ value: unit.id, label: unit.name }))} value={filters.orgUnitId} />
          <Select aria-label="Source" empty="All sources" onChange={(event) => update({ externalSource: event.target.value })} options={ITAM_SOURCES.map((value) => ({ value, label: humanize(value) }))} value={filters.externalSource} />
          <label className="flex items-center gap-2 text-sm lg:col-span-6">
            <input checked={filters.unassignedOnly} onChange={(event) => update({ unassignedOnly: event.target.checked })} type="checkbox" />Unassigned only
          </label>
        </div>

        {assets.error ? <ErrorNotice error={assets.error} onRetry={assets.reload} />
          : assets.loading || !assets.data ? <Skeleton />
          : assets.data.length === 0 ? (
            filtered ? (
              <EmptyState title="No assets match these filters"><Button onClick={() => update(NO_FILTERS)} type="button" variant="outline">Clear filters</Button></EmptyState>
            ) : (
              <EmptyState description="Add assets by hand, or configure a GLPI / Jira connector to sync them." title="No assets yet">
                {canEdit && <Button onClick={() => setAdding(true)} type="button">Add your first asset</Button>}
                {canEdit && <Button onClick={() => setImporting(true)} type="button" variant="outline"><Upload size={16} />Import CSV</Button>}
                {user?.role === "ADMIN" && <Link className={buttonVariants({ variant: "outline" })} href="/admin/integrations">Configure GLPI / Jira connector</Link>}
              </EmptyState>
            )
          ) : (
            <>
              <DataTable headers={["Asset tag", "Name", "Category", "Owner", "Org / location", "Source", "Twin / Wazuh", "Warranty", "Status"]}>
                {assets.data.map((asset) => (
                  <tr className="hover:bg-muted/30" key={asset.id}>
                    <td><Link className={linkClass} href={`/assets/${asset.id}`}>{asset.assetTag}</Link></td>
                    <td>{asset.name}</td>
                    <td>{asset.category}</td>
                    <td>{asset.owner?.fullName ?? <span className="text-muted-foreground">Unassigned</span>}</td>
                    <td>{asset.orgUnit?.name ?? "—"}<span className="block text-xs text-muted-foreground">{asset.location?.name}</span></td>
                    <td><SourceBadge source={asset.externalSource} /></td>
                    <td>
                      {asset.deviceInstance
                        ? <div className="flex flex-col items-start gap-1"><Badge tone="blue">{asset.deviceInstance.hostname}</Badge><WazuhBadge link={asset.deviceInstance.socLink} /></div>
                        : <Badge>Not linked</Badge>}
                    </td>
                    <td><ExpiryBadge date={asset.warrantyExpiry} /></td>
                    <td><AssetStatusBadge status={asset.status} /></td>
                  </tr>
                ))}
              </DataTable>
              <Pager onChange={setPage} page={page} pageSize={PAGE_SIZE} total={Number(assets.meta.total ?? 0)} />
            </>
          )}
      </div>
      {adding && <AssetFormModal onClose={() => setAdding(false)} onSaved={assets.reload} />}
      {importing && <AssetImportModal onClose={() => setImporting(false)} onImported={assets.reload} />}
    </AppShell>
  );
}
