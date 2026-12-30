import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { sanitizeCsvCell } from "@/lib/security";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import {
  assertOrgUnitRefs,
  booleanParam,
  dateInput,
  expiryWindow,
  idSchema,
  type ItamActor,
  moneyInput,
  optionalId,
  optionalText,
  paginationShape,
  parseInput,
  requiredText,
  runMutation,
  writeAudit,
} from "./organizationService";

const assetStatus = z.enum(["IN_USE", "IN_STOCK", "MAINTENANCE", "RETIRED", "DISPOSED", "LOST"]);
const assetShape = {
  assetTag: requiredText(64),
  name: requiredText(200),
  category: requiredText(64),
  serialNumber: optionalText(128),
  manufacturer: optionalText(128),
  modelName: optionalText(128),
  status: assetStatus.optional(),
  deviceInstanceId: optionalId,
  ownerId: optionalId,
  orgUnitId: optionalId,
  locationId: optionalId,
  purchaseDate: dateInput.nullable().optional(),
  warrantyExpiry: dateInput.nullable().optional(),
  purchaseCostVnd: moneyInput.nullable().optional(),
  notes: optionalText(4000),
  exposure: z
    .enum(["INTERNET_REACHABLE", "INTERNAL_REACHABLE", "LOCAL_PREREQ", "CONSTRAINED_VERIFIED", "UNKNOWN"])
    .optional(),
  businessTier: z.enum(["TIER_0", "PRODUCTION", "STANDARD", "LAB", "UNKNOWN"]).optional(),
};
const createAssetSchema = z.strictObject(assetShape);
const updateAssetSchema = z.strictObject(assetShape).partial();

const assetFilterShape = {
  search: z.string().trim().max(200).optional(),
  status: assetStatus.optional(),
  category: z.string().trim().max(64).optional(),
  orgUnitId: idSchema.optional(),
  locationId: idSchema.optional(),
  externalSource: z.enum(["NATIVE", "GLPI", "JIRA"]).optional(),
  unassignedOnly: booleanParam.optional(),
};
const assetFilterSchema = z.object(assetFilterShape);
const listAssetsSchema = z.object({ ...assetFilterShape, ...paginationShape });

const assetInclude = {
  owner: { select: { id: true, fullName: true, email: true } },
  orgUnit: { select: { id: true, code: true, name: true } },
  location: { select: { id: true, code: true, name: true } },
  deviceInstance: {
    select: {
      id: true,
      hostname: true,
      displayName: true,
      status: true,
      managementIp: true,
      socLink: { select: { wazuhAgentId: true, agentStatus: true, lastSyncedAt: true } },
    },
  },
} satisfies Prisma.AssetProfileInclude;

function assetWhere(filters: z.infer<typeof assetFilterSchema>): Prisma.AssetProfileWhereInput {
  const { search, status, category, orgUnitId, locationId, externalSource, unassignedOnly } = filters;
  const contains = { contains: search ?? "", mode: "insensitive" as const };
  return {
    status,
    category,
    orgUnitId,
    locationId,
    externalSource,
    ...(unassignedOnly ? { ownerId: null } : {}),
    ...(search
      ? {
          OR: [
            { assetTag: contains },
            { name: contains },
            { serialNumber: contains },
            { manufacturer: contains },
            { modelName: contains },
            { owner: { is: { fullName: contains } } },
          ],
        }
      : {}),
  };
}

export async function listAssets(filters: unknown = {}) {
  const { page, pageSize, ...rest } = parseInput(listAssetsSchema, filters);
  const where = assetWhere(rest);
  const prisma = getPrismaClient();
  const [items, total] = await Promise.all([
    prisma.assetProfile.findMany({
      where,
      include: assetInclude,
      orderBy: [{ assetTag: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.assetProfile.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

/** Inventory-wide KPIs, independent of list filters. */
export async function getAssetSummary(now: Date = new Date()) {
  const assets = getPrismaClient().assetProfile;
  const count = (where: Prisma.AssetProfileWhereInput = {}) => assets.count({ where });
  const [
    total,
    inUse,
    inStock,
    maintenance,
    retired,
    unassigned,
    warrantyExpiringSoon,
    linkedToDigitalTwin,
    linkedToWazuh,
  ] = await Promise.all([
    count(),
    count({ status: "IN_USE" }),
    count({ status: "IN_STOCK" }),
    count({ status: "MAINTENANCE" }),
    count({ status: "RETIRED" }),
    count({ ownerId: null }),
    count({ warrantyExpiry: expiryWindow(now) }),
    count({ deviceInstanceId: { not: null } }),
    count({ deviceInstance: { is: { socLink: { isNot: null } } } }),
  ]);
  return {
    total,
    inUse,
    inStock,
    maintenance,
    retired,
    unassigned,
    warrantyExpiringSoon,
    linkedToDigitalTwin,
    linkedToWazuh,
  };
}

const isoDate = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";

export async function exportAssetsCsv(filters: unknown = {}): Promise<string> {
  // Pagination parameters are ignored: an export always covers every match.
  const assets = await getPrismaClient().assetProfile.findMany({
    where: assetWhere(parseInput(assetFilterSchema, filters)),
    include: assetInclude,
    orderBy: [{ assetTag: "asc" }],
  });
  const header = [
    "Asset Tag", "Name", "Category", "Status", "Serial Number", "Manufacturer", "Model", "Owner",
    "Owner Email", "Department", "Location", "Purchase Date", "Warranty Expiry", "Purchase Cost (VND)",
    "Source", "Device Hostname", "Notes",
  ];
  const rows = assets.map((asset) => [
    asset.assetTag, asset.name, asset.category, asset.status, asset.serialNumber, asset.manufacturer,
    asset.modelName, asset.owner?.fullName, asset.owner?.email, asset.orgUnit?.name, asset.location?.name,
    isoDate(asset.purchaseDate), isoDate(asset.warrantyExpiry), asset.purchaseCostVnd,
    asset.externalSource, asset.deviceInstance?.hostname, asset.notes,
  ]);
  // The BOM makes Excel read Vietnamese text as UTF-8.
  return `\uFEFF${[header, ...rows].map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n")}\r\n`;
}

export async function getAsset(id: string) {
  const asset = await getPrismaClient().assetProfile.findUnique({ where: { id }, include: assetInclude });
  if (!asset) throw new AppError("ASSET_NOT_FOUND", "Asset was not found.", 404);
  return asset;
}

async function assertAssetRefs(
  tx: Prisma.TransactionClient,
  data: z.infer<typeof updateAssetSchema>,
  assetId: string | null,
) {
  await assertOrgUnitRefs(tx, data);
  if (data.ownerId && !(await tx.person.findUnique({ where: { id: data.ownerId }, select: { id: true } }))) {
    throw new AppError("PERSON_NOT_FOUND", "ownerId: person was not found.", 404);
  }
  if (!data.deviceInstanceId) return;
  const device = await tx.deviceInstance.findUnique({
    where: { id: data.deviceInstanceId },
    select: { assetProfile: { select: { id: true } } },
  });
  if (!device) throw new AppError("DEVICE_NOT_FOUND", "deviceInstanceId: device was not found.", 404);
  if (device.assetProfile && device.assetProfile.id !== assetId) {
    throw new AppError("DEVICE_ALREADY_LINKED", "This device is already linked to another asset.", 409);
  }
}

export async function createAsset(input: unknown, actor: ItamActor) {
  const data = parseInput(createAssetSchema, input);
  return runMutation(async (tx) => {
    await assertAssetRefs(tx, data, null);
    const created = await tx.assetProfile.create({ data });
    await writeAudit(tx, actor, "ASSET_CREATE", "AssetProfile", created.id, undefined, created);
    return created;
  });
}

export async function updateAsset(id: string, input: unknown, actor: ItamActor) {
  const data = parseInput(updateAssetSchema, input);
  return runMutation(async (tx) => {
    const before = await tx.assetProfile.findUnique({ where: { id } });
    if (!before) throw new AppError("ASSET_NOT_FOUND", "Asset was not found.", 404);
    await assertAssetRefs(tx, data, id);
    const updated = await tx.assetProfile.update({ where: { id }, data });
    await writeAudit(tx, actor, "ASSET_UPDATE", "AssetProfile", id, before, updated);
    return updated;
  });
}

export async function deleteAsset(id: string, actor: ItamActor) {
  return runMutation(async (tx) => {
    const before = await tx.assetProfile.findUnique({ where: { id } });
    if (!before) throw new AppError("ASSET_NOT_FOUND", "Asset was not found.", 404);
    await tx.assetProfile.delete({ where: { id } });
    await writeAudit(tx, actor, "ASSET_DELETE", "AssetProfile", id, before);
    return { id };
  });
}
