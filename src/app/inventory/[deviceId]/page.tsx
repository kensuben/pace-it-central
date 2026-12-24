import Link from "next/link";
import { notFound } from "next/navigation";

import { AppShell } from "@/components/app-shell";
import { DeviceActions } from "@/components/inventory/device-actions";
import { DeviceSecurityPanel } from "@/components/inventory/device-security-panel";
import type { LocationOption } from "@/components/inventory/create-device-form";
import { ModelSwap } from "@/components/inventory/model-swap";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AppError } from "@/server/errors";
import {
  getInventoryDevice,
  getInventoryOptions,
} from "@/server/services/inventoryService";

export const dynamic = "force-dynamic";

interface DevicePageProps {
  params: Promise<{ deviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function DevicePage({
  params,
  searchParams,
}: DevicePageProps) {
  const [{ deviceId }, query] = await Promise.all([params, searchParams]);
  const scenarioValue = query.scenarioId;
  const scenarioId = Array.isArray(scenarioValue)
    ? scenarioValue[0]
    : scenarioValue;
  if (!scenarioId) notFound();
  const device = await getInventoryDevice(scenarioId, deviceId).catch(
    (error: unknown) => {
      if (error instanceof AppError && error.status === 404) notFound();
      throw error;
    },
  );
  const options = await getInventoryOptions();
  const locations: LocationOption[] = options.buildings.flatMap((building) =>
    building.floors.flatMap((floor) => {
      const floorOption: LocationOption = {
        key: `${building.id}:${floor.id}`,
        label: `${building.code} / ${floor.code}`,
        buildingId: building.id,
        floorId: floor.id,
        zoneId: null,
        rackId: null,
      };
      return [
        floorOption,
        ...floor.zones.flatMap((zone) => {
          const zoneOption: LocationOption = {
            key: `${building.id}:${floor.id}:${zone.id}`,
            label: `${building.code} / ${floor.code} / ${zone.code}`,
            buildingId: building.id,
            floorId: floor.id,
            zoneId: zone.id,
            rackId: null,
          };
          return [
            zoneOption,
            ...zone.racks.map((rack): LocationOption => ({
              key: `${building.id}:${floor.id}:${zone.id}:${rack.id}`,
              label: `${building.code} / ${floor.code} / ${zone.code} / ${rack.code}`,
              buildingId: building.id,
              floorId: floor.id,
              zoneId: zone.id,
              rackId: rack.id,
            })),
          ];
        }),
      ];
    }),
  );
  const currentLocationKey = [
    device.buildingId,
    device.floorId,
    device.zoneId,
    device.rackId,
  ]
    .filter(Boolean)
    .join(":");
  const links = device.ports.flatMap((port) => [
    ...port.sourceLinks.map((physicalLink) => ({
      ...physicalLink,
      localPort: port.name,
      remotePort: physicalLink.targetPort.name,
      remoteDevice: physicalLink.targetPort.device.hostname,
    })),
    ...port.targetLinks.map((physicalLink) => ({
      ...physicalLink,
      localPort: port.name,
      remotePort: physicalLink.sourcePort.name,
      remoteDevice: physicalLink.sourcePort.device.hostname,
    })),
  ]);

  return (
    <AppShell>
      <div className="space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <Link
              className="text-sm text-primary hover:underline"
              href={`/inventory?scenarioId=${scenarioId}`}
            >
              ← Inventory
            </Link>
            <h1 className="mt-3 text-4xl font-bold">{device.hostname}</h1>
            <p className="mt-2 text-muted-foreground">
              {device.displayName} · {device.scenario.name}
              {device.scenario.isLocked ? " · Locked" : ""}
            </p>
          </div>
          <Link
            className="rounded-md border px-4 py-2 font-semibold text-primary hover:bg-accent"
            href={`/floors/${device.floorId}/map?scenarioId=${scenarioId}`}
          >
            Locate on 2D map →
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Change Model</CardTitle>
          </CardHeader>
          <CardContent>
            <ModelSwap
              currentModelId={device.modelId}
              deviceId={device.id}
              locked={device.scenario.isLocked}
              models={options.models}
              scenarioId={scenarioId}
            />
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Overview</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Model</dt>
                  <dd>
                    {device.model.vendor.name} {device.model.modelName}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Category</dt>
                  <dd>{device.model.category}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Location</dt>
                  <dd>
                    {device.building.code} / {device.floor.code}
                    {device.zone ? ` / ${device.zone.code}` : ""}
                    {device.rack ? ` / ${device.rack.code}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Rack unit</dt>
                  <dd>{device.rackUnitStart ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Management IP</dt>
                  <dd>{device.managementIp ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Asset / serial</dt>
                  <dd>
                    {device.assetTag ?? "—"} / {device.serialNumber ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Đơn giá hiệu lực</dt>
                  <dd>
                    {(device.unitPriceOverrideVnd ??
                      device.model.unitPriceVnd) === null
                      ? "Chưa có giá"
                      : `${new Intl.NumberFormat("vi-VN").format(device.unitPriceOverrideVnd ?? device.model.unitPriceVnd ?? 0)} ₫`}
                    {device.unitPriceOverrideVnd !== null
                      ? " · Giá riêng"
                      : " · Giá model"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">VAT / Nguồn giá</dt>
                  <dd>
                    {(device.priceVatRateOverrideBps ??
                      device.model.priceVatRateBps) / 100}
                    % /{" "}
                    {device.pricingSourceOverride ??
                      device.model.pricingSource ??
                      "—"}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Mutation</CardTitle>
            </CardHeader>
            <CardContent>
              <DeviceActions
                currentStatus={device.status}
                currentHostname={device.hostname}
                currentDisplayName={device.displayName}
                currentLocationKey={currentLocationKey}
                currentRackUnit={device.rackUnitStart}
                modelUnitPriceVnd={device.model.unitPriceVnd}
                modelVatRateBps={device.model.priceVatRateBps}
                modelPricingSource={device.model.pricingSource}
                currentUnitPriceOverrideVnd={device.unitPriceOverrideVnd}
                currentVatRateOverrideBps={device.priceVatRateOverrideBps}
                currentPricingSourceOverride={device.pricingSourceOverride}
                deviceId={device.id}
                locked={device.scenario.isLocked}
                scenarioId={device.scenarioId}
                locations={locations}
              />
            </CardContent>
          </Card>
        </div>

        <DeviceSecurityPanel deviceInstanceId={device.id} hostname={device.hostname} />

        <Card>
          <CardHeader>
            <CardTitle>Ports ({device.ports.length})</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-3xl text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pb-3">Index</th>
                  <th>Name</th>
                  <th>Media</th>
                  <th>Supported speeds</th>
                  <th>Admin</th>
                  <th>Operational</th>
                </tr>
              </thead>
              <tbody>
                {device.ports.map((port) => (
                  <tr className="border-t" key={port.id}>
                    <td className="py-3">{port.index}</td>
                    <td className="font-medium">{port.name}</td>
                    <td>{port.media}</td>
                    <td>
                      {port.supportedSpeedsMbps
                        .map((speed) => `${speed} Mbps`)
                        .join(", ")}
                    </td>
                    <td>{port.adminStatus}</td>
                    <td>{port.operationalStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Physical links ({links.length})</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {links.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Chưa có link. Tạo kết nối bằng port trong topology editor.
              </p>
            ) : (
              <table className="w-full min-w-3xl text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="pb-3">Local port</th>
                    <th>Remote endpoint</th>
                    <th>Type / speed</th>
                    <th>Status</th>
                    <th>Cable</th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((physicalLink) => (
                    <tr className="border-t" key={physicalLink.id}>
                      <td className="py-3 font-medium">
                        {physicalLink.localPort}
                      </td>
                      <td>
                        {physicalLink.remoteDevice} / {physicalLink.remotePort}
                      </td>
                      <td>
                        {physicalLink.linkType} / {physicalLink.speedMbps} Mbps
                      </td>
                      <td>{physicalLink.status}</td>
                      <td>{physicalLink.cableLabel ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <Link
              className="mt-4 inline-block font-semibold text-primary hover:underline"
              href={`/topology/${scenarioId}`}
            >
              Locate in topology →
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Deferred detail sections</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Scenario simulation và capacity/risk dashboard thuộc M5.
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
