import { z } from "zod";

import type { AssetStatus, Prisma } from "@/generated/prisma/client";
import { sanitizeCsvCell } from "@/lib/security";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import { type ItamActor, parseInput, runMutation, writeAudit } from "./organizationService";

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_ROWS = 2000;
const PREVIEW_LIMIT = 50;

const VALID_STATUSES = new Set<AssetStatus>([
  "IN_USE",
  "IN_STOCK",
  "MAINTENANCE",
  "RETIRED",
  "DISPOSED",
  "LOST",
]);

type CanonicalField =
  | "assetTag"
  | "name"
  | "category"
  | "status"
  | "serialNumber"
  | "manufacturer"
  | "modelName"
  | "ownerEmail"
  | "ownerName"
  | "department"
  | "location"
  | "purchaseDate"
  | "warrantyExpiry"
  | "purchaseCostVnd"
  | "deviceHostname"
  | "notes";

const HEADER_ALIASES: Record<string, CanonicalField> = {
  "asset tag": "assetTag",
  assettag: "assetTag",
  tag: "assetTag",
  "ma tai san": "assetTag",
  "mã tài sản": "assetTag",

  name: "name",
  "asset name": "name",
  ten: "name",
  tên: "name",
  "tên thiết bị": "name",

  category: "category",
  type: "category",
  loai: "category",
  loại: "category",
  "danh mục": "category",

  status: "status",
  "trang thai": "status",
  "trạng thái": "status",

  "serial number": "serialNumber",
  serial: "serialNumber",
  "s/n": "serialNumber",
  sn: "serialNumber",

  manufacturer: "manufacturer",
  vendor: "manufacturer",
  brand: "manufacturer",
  hang: "manufacturer",
  hãng: "manufacturer",

  model: "modelName",
  "model name": "modelName",

  "owner email": "ownerEmail",
  email: "ownerEmail",

  owner: "ownerName",
  "owner name": "ownerName",
  "người sử dụng": "ownerName",

  department: "department",
  "org unit": "department",
  organization: "department",
  "phong ban": "department",
  "phòng ban": "department",

  location: "location",
  site: "location",
  "vi tri": "location",
  "vị trí": "location",

  "purchase date": "purchaseDate",
  "ngay mua": "purchaseDate",
  "ngày mua": "purchaseDate",

  "warranty expiry": "warrantyExpiry",
  "han bao hanh": "warrantyExpiry",
  "hạn bảo hành": "warrantyExpiry",

  "purchase cost (vnd)": "purchaseCostVnd",
  "purchase cost": "purchaseCostVnd",
  "purchase cost vnd": "purchaseCostVnd",
  cost: "purchaseCostVnd",
  "cost vnd": "purchaseCostVnd",
  "gia mua": "purchaseCostVnd",
  "giá mua": "purchaseCostVnd",

  "device hostname": "deviceHostname",
  hostname: "deviceHostname",

  notes: "notes",
  note: "notes",
  "ghi chu": "notes",
  "ghi chú": "notes",
};

const REQUIRED_FIELDS: CanonicalField[] = ["assetTag", "name", "category"];

const FIELD_LABELS: Record<CanonicalField, string> = {
  assetTag: "Asset Tag",
  name: "Name",
  category: "Category",
  status: "Status",
  serialNumber: "Serial Number",
  manufacturer: "Manufacturer",
  modelName: "Model",
  ownerEmail: "Owner Email",
  ownerName: "Owner",
  department: "Department",
  location: "Location",
  purchaseDate: "Purchase Date",
  warrantyExpiry: "Warranty Expiry",
  purchaseCostVnd: "Purchase Cost (VND)",
  deviceHostname: "Device Hostname",
  notes: "Notes",
};

const importOptionsSchema = z.object({
  csv: z.string(),
  mode: z.enum(["upsert", "create_only"]).default("upsert"),
  dryRun: z.boolean().default(false),
  skipInvalid: z.boolean().default(false),
  filename: z.string().trim().max(200).optional(),
});

export interface ParsedCsv {
  headers: string[];
  rows: Array<{ rowNumber: number; values: string[] }>;
}

export type AssetImportAction = "CREATE" | "UPDATE" | "SKIP" | "ERROR";

export interface AssetCsvImportError {
  rowNumber: number;
  assetTag: string;
  message: string;
}

export interface AssetCsvPreviewRow {
  rowNumber: number;
  action: AssetImportAction;
  assetTag: string;
  name: string;
  category: string;
  status: string;
  owner?: string | null;
  department?: string | null;
  location?: string | null;
  error?: string;
}

export interface AssetCsvImportResult {
  dryRun: boolean;
  mode: "upsert" | "create_only";
  totalRows: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: AssetCsvImportError[];
  preview: AssetCsvPreviewRow[];
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function detectDelimiter(text: string): "," | ";" {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === "\n" || ch === "\r") break;
      if (ch === ",") commas += 1;
      else if (ch === ";") semicolons += 1;
    }
  }
  return semicolons > 0 && commas === 0 ? ";" : ",";
}

/** RFC-4180 CSV parser preserving Excel 1-based starting row numbers and embedded newlines. */
export function parseCsvText(raw: string): ParsedCsv {
  if (Buffer.byteLength(raw, "utf8") > MAX_CSV_BYTES) {
    throw new AppError("CSV_TOO_LARGE", `CSV file exceeds the ${MAX_CSV_BYTES / (1024 * 1024)} MB limit.`, 413);
  }
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const delimiter = detectDelimiter(text);

  const records: Array<{ rowNumber: number; values: string[] }> = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let hasContent = false;

  const pushRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim() !== "")) {
      records.push({ rowNumber: rowStartLine, values: row });
    }
    row = [];
    cell = "";
    hasContent = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r") {
          if (text[i + 1] === "\n") i += 1;
          line += 1;
          cell += "\n";
        } else if (ch === "\n") {
          line += 1;
          cell += "\n";
        } else {
          cell += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (!hasContent) {
        rowStartLine = line;
        hasContent = true;
      }
      inQuotes = true;
    } else if (ch === delimiter) {
      if (!hasContent) {
        rowStartLine = line;
        hasContent = true;
      }
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (hasContent || row.length > 0 || cell.length > 0) {
        pushRow();
      }
      line += 1;
      rowStartLine = line;
    } else {
      if (!hasContent) {
        rowStartLine = line;
        hasContent = true;
      }
      cell += ch;
    }
  }

  if (hasContent || row.length > 0 || cell.length > 0) {
    pushRow();
  }

  if (records.length === 0) {
    throw new AppError("CSV_EMPTY", "CSV file is empty.", 400);
  }
  const [headerRecord, ...dataRows] = records;
  if (dataRows.length === 0) {
    throw new AppError("CSV_EMPTY", "CSV file has no data rows.", 400);
  }
  if (dataRows.length > MAX_CSV_ROWS) {
    throw new AppError("CSV_TOO_MANY_ROWS", `CSV file exceeds the maximum of ${MAX_CSV_ROWS} rows.`, 400);
  }

  return {
    headers: headerRecord.values.map((value) => value.trim()),
    rows: dataRows,
  };
}

export function getAssetsImportTemplateCsv(): string {
  const header = [
    "Asset Tag",
    "Name",
    "Category",
    "Status",
    "Serial Number",
    "Manufacturer",
    "Model",
    "Owner Email",
    "Department",
    "Location",
    "Purchase Date",
    "Warranty Expiry",
    "Purchase Cost (VND)",
    "Device Hostname",
    "Notes",
  ];
  const examples = [
    [
      "LAP-001",
      "Dell Latitude 5440",
      "LAPTOP",
      "IN_USE",
      "SN-DEMO-001",
      "Dell",
      "Latitude 5440",
      "",
      "",
      "",
      "2026-01-15",
      "2029-01-15",
      "28500000",
      "",
      "Example laptop row (replace or remove before importing)",
    ],
    [
      "SW-001",
      "Core Switch Spare",
      "SWITCH",
      "IN_STOCK",
      "SN-DEMO-002",
      "Cisco",
      "Catalyst 9300",
      "",
      "",
      "",
      "2026-02-01",
      "2031-02-01",
      "120000000",
      "",
      "Example switch row (replace or remove before importing)",
    ],
  ];
  return `\uFEFF${[header, ...examples].map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n")}\r\n`;
}

function parseStrictDate(raw: string, fieldName: string): Date {
  const value = raw.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new Error(`${fieldName} is not a valid calendar date: "${value}".`);
    }
    return parsed;
  }
  const iso = z.iso.datetime({ offset: true }).safeParse(value);
  if (iso.success) return new Date(iso.data);
  throw new Error(`${fieldName} must use YYYY-MM-DD format (got "${value}").`);
}

function parseCost(raw: string): number {
  const cleaned = raw.trim().replace(/[,\s]/g, "");
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > 1e15) {
    throw new Error(`Purchase cost must be a number between 0 and 1e15 (got "${raw.trim()}").`);
  }
  return num;
}

function parseStatus(raw: string): AssetStatus {
  const trimmed = raw.trim();
  if (!trimmed) return "IN_USE";
  const normalized = trimmed.toUpperCase().replace(/[\s-]+/g, "_") as AssetStatus;
  if (!VALID_STATUSES.has(normalized)) {
    throw new Error(
      `Invalid status "${trimmed}". Allowed: ${[...VALID_STATUSES].join(", ")}.`,
    );
  }
  return normalized;
}

function checkMaxLength(value: string, max: number, label: string): void {
  if (value.length > max) {
    throw new Error(`${label} exceeds ${max} characters.`);
  }
}

interface LookupMaps {
  existingByTag: Map<string, { id: string; assetTag: string; deviceInstanceId: string | null }>;
  personByEmail: Map<string, { id: string; label: string }>;
  personByName: Map<string, Array<{ id: string; label: string }>>;
  deptByCode: Map<string, Array<{ id: string; label: string }>>;
  deptByName: Map<string, Array<{ id: string; label: string }>>;
  locByCode: Map<string, Array<{ id: string; label: string }>>;
  locByName: Map<string, Array<{ id: string; label: string }>>;
  deviceByHostname: Map<string, Array<{ id: string; hostname: string; linkedAssetId: string | null }>>;
}

function pushMulti<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function resolveUnique(
  value: string,
  primary: Map<string, Array<{ id: string; label: string }>>,
  secondary: Map<string, Array<{ id: string; label: string }>> | null,
  label: string,
): { id: string; label: string } {
  const key = value.toLowerCase();
  const matches = primary.get(key) ?? secondary?.get(key) ?? [];
  if (matches.length === 0) throw new Error(`${label} "${value}" was not found.`);
  if (matches.length > 1) throw new Error(`${label} "${value}" is ambiguous (${matches.length} matches).`);
  return matches[0];
}

interface PlannedMutation {
  action: "CREATE" | "UPDATE";
  existingId?: string;
  createData: Prisma.AssetProfileUncheckedCreateInput;
  updateData: Prisma.AssetProfileUncheckedUpdateInput;
}

export async function importAssetsCsv(
  rawInput: unknown,
  actor: ItamActor,
): Promise<AssetCsvImportResult> {
  const { csv, mode, dryRun, skipInvalid, filename } = parseInput(importOptionsSchema, rawInput);
  const parsed = parseCsvText(csv);

  const columnIndex = new Map<CanonicalField, number>();
  parsed.headers.forEach((header, idx) => {
    const field = HEADER_ALIASES[normalizeHeader(header)];
    if (field && !columnIndex.has(field)) {
      columnIndex.set(field, idx);
    }
  });

  const missing = REQUIRED_FIELDS.filter((field) => !columnIndex.has(field));
  if (missing.length > 0) {
    throw new AppError(
      "CSV_MISSING_COLUMNS",
      `Missing required columns: ${missing.map((field) => FIELD_LABELS[field]).join(", ")}.`,
      400,
    );
  }

  const getCell = (values: string[], field: CanonicalField): string => {
    const idx = columnIndex.get(field);
    return idx === undefined ? "" : (values[idx] ?? "").trim();
  };
  const hasColumn = (field: CanonicalField) => columnIndex.has(field);

  const assetTags = [
    ...new Set(parsed.rows.map((row) => getCell(row.values, "assetTag")).filter(Boolean)),
  ];
  const needsDevices =
    hasColumn("deviceHostname") &&
    parsed.rows.some((row) => getCell(row.values, "deviceHostname") !== "");

  const prisma = getPrismaClient();
  const [existingAssets, people, orgUnits, devices] = await Promise.all([
    assetTags.length > 0
      ? prisma.assetProfile.findMany({
          where: { assetTag: { in: assetTags } },
          select: { id: true, assetTag: true, deviceInstanceId: true },
        })
      : Promise.resolve([]),
    hasColumn("ownerEmail") || hasColumn("ownerName")
      ? prisma.person.findMany({ select: { id: true, email: true, fullName: true } })
      : Promise.resolve([]),
    hasColumn("department") || hasColumn("location")
      ? prisma.organizationUnit.findMany({ select: { id: true, code: true, name: true, kind: true } })
      : Promise.resolve([]),
    needsDevices
      ? prisma.deviceInstance.findMany({
          select: { id: true, hostname: true, assetProfile: { select: { id: true } } },
        })
      : Promise.resolve([]),
  ]);

  const lookups: LookupMaps = {
    existingByTag: new Map(existingAssets.map((a) => [a.assetTag, a])),
    personByEmail: new Map(),
    personByName: new Map(),
    deptByCode: new Map(),
    deptByName: new Map(),
    locByCode: new Map(),
    locByName: new Map(),
    deviceByHostname: new Map(),
  };

  for (const person of people) {
    const info = { id: person.id, label: person.fullName };
    lookups.personByEmail.set(person.email.trim().toLowerCase(), info);
    pushMulti(lookups.personByName, person.fullName.trim().toLowerCase(), info);
  }
  for (const unit of orgUnits) {
    const info = { id: unit.id, label: unit.name };
    if (unit.kind === "LOCATION") {
      pushMulti(lookups.locByCode, unit.code.trim().toLowerCase(), info);
      pushMulti(lookups.locByName, unit.name.trim().toLowerCase(), info);
    } else {
      pushMulti(lookups.deptByCode, unit.code.trim().toLowerCase(), info);
      pushMulti(lookups.deptByName, unit.name.trim().toLowerCase(), info);
    }
  }
  for (const device of devices) {
    pushMulti(lookups.deviceByHostname, device.hostname.trim().toLowerCase(), {
      id: device.id,
      hostname: device.hostname,
      linkedAssetId: device.assetProfile?.id ?? null,
    });
  }

  const seenTags = new Map<string, number>();
  const claimedDevices = new Map<string, number>();
  const errors: AssetCsvImportError[] = [];
  const preview: AssetCsvPreviewRow[] = [];
  const mutations: PlannedMutation[] = [];

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of parsed.rows) {
    const assetTag = getCell(row.values, "assetTag");
    const name = getCell(row.values, "name");
    const category = getCell(row.values, "category");
    const rawStatus = getCell(row.values, "status");

    try {
      if (!assetTag) throw new Error("Asset Tag is required.");
      checkMaxLength(assetTag, 64, "Asset Tag");
      if (!name) throw new Error("Name is required.");
      checkMaxLength(name, 200, "Name");
      if (!category) throw new Error("Category is required.");
      checkMaxLength(category, 64, "Category");

      const firstSeen = seenTags.get(assetTag);
      if (firstSeen !== undefined) {
        throw new Error(`Duplicate Asset Tag in CSV (first seen at row ${firstSeen}).`);
      }
      seenTags.set(assetTag, row.rowNumber);

      const status = parseStatus(rawStatus);
      const serialNumber = getCell(row.values, "serialNumber");
      const manufacturer = getCell(row.values, "manufacturer");
      const modelName = getCell(row.values, "modelName");
      const notes = getCell(row.values, "notes");
      if (serialNumber) checkMaxLength(serialNumber, 128, "Serial Number");
      if (manufacturer) checkMaxLength(manufacturer, 128, "Manufacturer");
      if (modelName) checkMaxLength(modelName, 128, "Model");
      if (notes) checkMaxLength(notes, 4000, "Notes");

      const purchaseDateRaw = getCell(row.values, "purchaseDate");
      const warrantyExpiryRaw = getCell(row.values, "warrantyExpiry");
      const purchaseCostRaw = getCell(row.values, "purchaseCostVnd");
      const purchaseDate = purchaseDateRaw ? parseStrictDate(purchaseDateRaw, "Purchase Date") : null;
      const warrantyExpiry = warrantyExpiryRaw ? parseStrictDate(warrantyExpiryRaw, "Warranty Expiry") : null;
      const purchaseCostVnd = purchaseCostRaw ? parseCost(purchaseCostRaw) : null;

      let owner: { id: string; label: string } | null = null;
      const ownerEmail = getCell(row.values, "ownerEmail");
      const ownerName = getCell(row.values, "ownerName");
      if (ownerEmail) {
        const found = lookups.personByEmail.get(ownerEmail.toLowerCase());
        if (!found) throw new Error(`Owner email "${ownerEmail}" was not found.`);
        owner = found;
      } else if (ownerName) {
        owner = resolveUnique(ownerName, lookups.personByName, null, "Owner");
      }

      const deptRaw = getCell(row.values, "department");
      const department = deptRaw
        ? resolveUnique(deptRaw, lookups.deptByCode, lookups.deptByName, "Department")
        : null;

      const locRaw = getCell(row.values, "location");
      const location = locRaw
        ? resolveUnique(locRaw, lookups.locByCode, lookups.locByName, "Location")
        : null;

      const existing = lookups.existingByTag.get(assetTag);

      let deviceInstanceId: string | null = null;
      const hostname = getCell(row.values, "deviceHostname");
      if (hostname) {
        const matches = lookups.deviceByHostname.get(hostname.toLowerCase()) ?? [];
        if (matches.length === 0) throw new Error(`Device hostname "${hostname}" was not found.`);
        if (matches.length > 1) {
          throw new Error(`Device hostname "${hostname}" is ambiguous across scenarios (${matches.length} matches).`);
        }
        const device = matches[0];
        if (device.linkedAssetId && device.linkedAssetId !== existing?.id) {
          throw new Error(`Device "${device.hostname}" is already linked to another asset.`);
        }
        const claimedAt = claimedDevices.get(device.id);
        if (claimedAt !== undefined) {
          throw new Error(`Device "${device.hostname}" is referenced multiple times in CSV (first at row ${claimedAt}).`);
        }
        claimedDevices.set(device.id, row.rowNumber);
        deviceInstanceId = device.id;
      }

      const action: "CREATE" | "UPDATE" | "SKIP" = existing
        ? mode === "create_only"
          ? "SKIP"
          : "UPDATE"
        : "CREATE";

      if (action === "SKIP") {
        skipped += 1;
      } else {
        const createData: Prisma.AssetProfileUncheckedCreateInput = {
          assetTag,
          name,
          category,
          status,
          serialNumber: hasColumn("serialNumber") ? serialNumber || null : undefined,
          manufacturer: hasColumn("manufacturer") ? manufacturer || null : undefined,
          modelName: hasColumn("modelName") ? modelName || null : undefined,
          ownerId: hasColumn("ownerEmail") || hasColumn("ownerName") ? owner?.id ?? null : undefined,
          orgUnitId: hasColumn("department") ? department?.id ?? null : undefined,
          locationId: hasColumn("location") ? location?.id ?? null : undefined,
          purchaseDate: hasColumn("purchaseDate") ? purchaseDate : undefined,
          warrantyExpiry: hasColumn("warrantyExpiry") ? warrantyExpiry : undefined,
          purchaseCostVnd: hasColumn("purchaseCostVnd") ? purchaseCostVnd : undefined,
          deviceInstanceId: hasColumn("deviceHostname") ? deviceInstanceId : undefined,
          notes: hasColumn("notes") ? notes || null : undefined,
          externalSource: "NATIVE",
        };

        const updateData: Prisma.AssetProfileUncheckedUpdateInput = {
          name,
          category,
          ...(hasColumn("status") ? { status } : {}),
          ...(hasColumn("serialNumber") ? { serialNumber: serialNumber || null } : {}),
          ...(hasColumn("manufacturer") ? { manufacturer: manufacturer || null } : {}),
          ...(hasColumn("modelName") ? { modelName: modelName || null } : {}),
          ...(hasColumn("ownerEmail") || hasColumn("ownerName") ? { ownerId: owner?.id ?? null } : {}),
          ...(hasColumn("department") ? { orgUnitId: department?.id ?? null } : {}),
          ...(hasColumn("location") ? { locationId: location?.id ?? null } : {}),
          ...(hasColumn("purchaseDate") ? { purchaseDate } : {}),
          ...(hasColumn("warrantyExpiry") ? { warrantyExpiry } : {}),
          ...(hasColumn("purchaseCostVnd") ? { purchaseCostVnd } : {}),
          ...(hasColumn("deviceHostname") ? { deviceInstanceId } : {}),
          ...(hasColumn("notes") ? { notes: notes || null } : {}),
        };

        mutations.push({ action, existingId: existing?.id, createData, updateData });
        if (action === "CREATE") created += 1;
        else updated += 1;
      }

      if (preview.length < PREVIEW_LIMIT) {
        preview.push({
          rowNumber: row.rowNumber,
          action,
          assetTag,
          name,
          category,
          status,
          owner: owner?.label ?? null,
          department: department?.label ?? null,
          location: location?.label ?? null,
        });
      }
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "Invalid row.";
      errors.push({ rowNumber: row.rowNumber, assetTag, message });
      if (preview.length < PREVIEW_LIMIT) {
        preview.push({
          rowNumber: row.rowNumber,
          action: "ERROR",
          assetTag,
          name,
          category,
          status: rawStatus || "IN_USE",
          error: message,
        });
      }
    }
  }

  const result: AssetCsvImportResult = {
    dryRun,
    mode,
    totalRows: parsed.rows.length,
    created,
    updated,
    skipped,
    failed,
    errors,
    preview,
  };

  if (dryRun) {
    return result;
  }

  if (errors.length > 0 && !skipInvalid) {
    throw new AppError(
      "CSV_VALIDATION_FAILED",
      `${errors.length} row(s) failed validation (first error at row ${errors[0].rowNumber}: ${errors[0].message}).`,
      400,
    );
  }

  if (mutations.length > 0) {
    await runMutation(async (tx) => {
      for (const mutation of mutations) {
        if (mutation.action === "CREATE") {
          await tx.assetProfile.create({ data: mutation.createData });
        } else if (mutation.existingId) {
          await tx.assetProfile.update({
            where: { id: mutation.existingId },
            data: mutation.updateData,
          });
        }
      }
      await writeAudit(tx, actor, "ASSET_IMPORT_CSV", "AssetProfile", "bulk-import", undefined, {
        filename: filename ?? null,
        mode,
        totalRows: result.totalRows,
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        failed: result.failed,
      });
    });
  }

  return result;
}
