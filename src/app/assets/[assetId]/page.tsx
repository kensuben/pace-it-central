"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { AssetFormModal } from "@/components/itam/asset-form-modal";
import { confirmDelete } from "@/components/itam/delete";
import { canEditItam, canEditTickets, countdownLabel, formatDate, formatDateTime, formatVnd } from "@/components/itam/format";
import { AssetStatusBadge, ExpiryBadge, SourceBadge, TicketPriorityBadge, TicketStatusBadge, WazuhBadge } from "@/components/itam/status-badges";
import { TicketFormModal } from "@/components/itam/ticket-form-modal";
import type { Asset, DeviceOption, Ticket } from "@/components/itam/types";
import { EmptyState, ErrorNotice, linkClass, PageHeader, ReadOnlyNotice, Skeleton } from "@/components/itam/ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function Details({ title, rows }: { title: string; rows: [string, React.ReactNode][] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        <dl className="space-y-3 text-sm">
          {rows.map(([label, value]) => (
            <div className="flex justify-between gap-4" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right break-words">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function AssetDetailPage() {
  const { assetId } = useParams<{ assetId: string }>();
  const router = useRouter();
  const user = useUser();
  const [modal, setModal] = useState<"edit" | "ticket" | null>(null);
  const id = encodeURIComponent(assetId);
  const resource = useResource<Asset>(`/api/assets/${id}`);
  const tickets = useResource<Ticket[]>(`/api/tickets?assetProfileId=${id}&pageSize=100`);
  const asset = resource.data?.id === assetId ? resource.data : undefined;
  // The device page needs the scenario id, which the asset payload does not carry.
  const devices = useResource<DeviceOption[]>(asset?.deviceInstanceId ? "/api/inventory" : null);
  const scenarioId = devices.data?.find((device) => device.id === asset?.deviceInstanceId)?.scenarioId;
  const canEdit = canEditItam(user?.role);
  const back = { href: "/assets", label: "All assets" };

  async function remove() {
    if (await confirmDelete(`/api/assets/${id}`, `asset ${asset?.assetTag}`)) router.push("/assets");
  }

  if (!asset) {
    return (
      <AppShell>
        <div className="space-y-6">
          <PageHeader back={back} title="Asset" />
          {resource.error ? <ErrorNotice error={resource.error} onRetry={resource.reload} /> : <Skeleton rows={6} />}
        </div>
      </AppShell>
    );
  }

  const device = asset.deviceInstance;
  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader back={back} description={`${asset.assetTag} · ${asset.category}`} title={asset.name}>
          {canEdit && <Button onClick={() => setModal("edit")} type="button">Edit</Button>}
          {canEdit && <Button onClick={() => void remove()} type="button" variant="destructive">Delete</Button>}
        </PageHeader>
        <div className="flex flex-wrap gap-2">
          <AssetStatusBadge status={asset.status} />
          <SourceBadge source={asset.externalSource} />
          <ExpiryBadge date={asset.warrantyExpiry} />
          <WazuhBadge link={device?.socLink} />
        </div>
        {user && !canEdit && <ReadOnlyNotice />}
        {resource.error && <ErrorNotice error={resource.error} onRetry={resource.reload} />}

        <div className="grid gap-4 lg:grid-cols-3">
          <Details rows={[
            ["Owner", asset.owner?.fullName ?? "Unassigned"],
            ["Owner email", asset.owner?.email],
            ["Department / org", asset.orgUnit?.name],
            ["Location", asset.location?.name],
          ]} title="Ownership" />
          <Details rows={[
            ["Purchase date", formatDate(asset.purchaseDate)],
            ["Purchase cost", formatVnd(asset.purchaseCostVnd)],
            ["Warranty expiry", formatDate(asset.warrantyExpiry)],
            ["Warranty countdown", countdownLabel(asset.warrantyExpiry)],
            ["Updated", formatDateTime(asset.updatedAt)],
          ]} title="Lifecycle" />
          <Details rows={[
            ["Serial number", asset.serialNumber],
            ["Manufacturer", asset.manufacturer],
            ["Model", asset.modelName],
            ["External ID", asset.externalId],
            ["Last synced", formatDateTime(asset.lastSyncedAt)],
          ]} title="Hardware" />
        </div>

        <Card>
          <CardHeader><CardTitle>Digital Twin &amp; security</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {device ? (
              <>
                <p><strong>{device.hostname}</strong> · {device.displayName}{device.managementIp ? ` · ${device.managementIp}` : ""} · {device.status}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <WazuhBadge link={device.socLink} />
                  {scenarioId && <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={`/inventory/${device.id}?scenarioId=${encodeURIComponent(scenarioId)}`}>Open Digital Twin device</Link>}
                  <Link className={buttonVariants({ size: "sm", variant: "ghost" })} href="/soc/devices">Manage device links</Link>
                </div>
              </>
            ) : <p className="text-muted-foreground">Not linked to a Digital Twin device.{canEdit ? " Use Edit to link one." : ""}</p>}
            {asset.notes && <p className="border-t pt-3 whitespace-pre-wrap">{asset.notes}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Linked tickets</CardTitle>
            {canEditTickets(user?.role) && <Button onClick={() => setModal("ticket")} size="sm" type="button" variant="outline">Create ticket</Button>}
          </CardHeader>
          <CardContent>
            {tickets.error ? <ErrorNotice error={tickets.error} onRetry={tickets.reload} />
              : !tickets.data ? <Skeleton rows={2} />
              : tickets.data.length === 0 ? <EmptyState title="No tickets for this asset" />
              : (
                <ul className="divide-y">
                  {tickets.data.map((ticket) => (
                    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm" key={ticket.id}>
                      <Link className={linkClass} href={`/tickets/${ticket.id}`}>#{ticket.ticketNumber} {ticket.title}</Link>
                      <span className="flex gap-2"><TicketPriorityBadge priority={ticket.priority} /><TicketStatusBadge status={ticket.status} /></span>
                    </li>
                  ))}
                </ul>
              )}
          </CardContent>
        </Card>
      </div>
      {modal === "edit" && <AssetFormModal asset={asset} onClose={() => setModal(null)} onSaved={resource.reload} />}
      {modal === "ticket" && user && <TicketFormModal assetId={asset.id} onClose={() => setModal(null)} onSaved={tickets.reload} user={user} />}
    </AppShell>
  );
}
