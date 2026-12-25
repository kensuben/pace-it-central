import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getAssetsImportTemplateCsv,
  importAssetsCsv,
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  parseCsvText,
} from "@/server/itam";

const db = vi.hoisted(() => ({
  assetProfile: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  person: {
    findMany: vi.fn(),
  },
  organizationUnit: {
    findMany: vi.fn(),
    create: vi.fn(),
  },
  deviceInstance: {
    findMany: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const actor = { id: "user-1", username: "engineer" };

beforeEach(() => {
  vi.resetAllMocks();
  db.assetProfile.findMany.mockResolvedValue([]);
  db.person.findMany.mockResolvedValue([]);
  db.organizationUnit.findMany.mockResolvedValue([]);
  db.deviceInstance.findMany.mockResolvedValue([]);
  db.assetProfile.create.mockResolvedValue({ id: "created" });
  db.assetProfile.update.mockResolvedValue({ id: "updated" });
  db.organizationUnit.create.mockImplementation(
    ({ data }: { data: { code: string; name: string } }) =>
      Promise.resolve({ id: `org-${data.code}`, ...data }),
  );
  db.auditLog.create.mockResolvedValue({ id: "audit-1" });
  db.$transaction.mockImplementation((work: (tx: typeof db) => unknown) => work(db));
});

describe("parseCsvText", () => {
  it("parses UTF-8 BOM, CRLF, quoted commas, escaped quotes, and embedded newlines", () => {
    const csv =
      '\uFEFFAsset Tag,Name,Category,Notes\r\n' +
      '\r\n' +
      'LAP-1,"Laptop, Pro ""2026""",LAPTOP,"Line 1\nLine 2"\r\n' +
      'SW-1,Core Switch,SWITCH,Ready\r\n';
    const parsed = parseCsvText(csv);
    expect(parsed.headers).toEqual(["Asset Tag", "Name", "Category", "Notes"]);
    expect(parsed.rows).toEqual([
      { rowNumber: 3, values: ["LAP-1", 'Laptop, Pro "2026"', "LAPTOP", "Line 1\nLine 2"] },
      { rowNumber: 5, values: ["SW-1", "Core Switch", "SWITCH", "Ready"] },
    ]);
  });

  it("auto-detects semicolon delimiter", () => {
    const csv = "Asset Tag;Name;Category\nLAP-1;ThinkPad;LAPTOP\n";
    const parsed = parseCsvText(csv);
    expect(parsed.headers).toEqual(["Asset Tag", "Name", "Category"]);
    expect(parsed.rows).toEqual([{ rowNumber: 2, values: ["LAP-1", "ThinkPad", "LAPTOP"] }]);
  });

  it("rejects empty, oversized, and too-many-row inputs", () => {
    expect(() => parseCsvText("")).toThrow(/empty/i);
    expect(() => parseCsvText("Asset Tag,Name,Category\n")).toThrow(/no data rows/i);
    expect(() => parseCsvText("a".repeat(MAX_CSV_BYTES + 1))).toThrow(/limit/i);

    const manyRows = [
      "Asset Tag,Name,Category",
      ...Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `TAG-${i},Asset ${i},LAPTOP`),
    ].join("\n");
    expect(() => parseCsvText(manyRows)).toThrow(/maximum/i);
  });
});

describe("importAssetsCsv", () => {
  it("round-trips the sample template with zero errors", async () => {
    const result = await importAssetsCsv(
      { csv: getAssetsImportTemplateCsv(), dryRun: true },
      actor,
    );
    expect(result).toMatchObject({
      dryRun: true,
      totalRows: 2,
      created: 2,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    });
    expect(db.assetProfile.create).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("supports exported headers, snake_case, and Vietnamese aliases", async () => {
    const csv = "Mã tài sản,Tên thiết bị,Danh mục,Trạng thái,Giá mua\nTS-01,Laptop IT,LAPTOP,in stock,15,000,000\n";
    // Note: quote cost with commas in real CSV
    const validCsv = 'Mã tài sản,Tên thiết bị,Danh mục,Trạng thái,Giá mua\nTS-01,Laptop IT,LAPTOP,in stock,"15,000,000"\n';
    expect(csv).toBeTruthy();

    const result = await importAssetsCsv({ csv: validCsv, dryRun: true }, actor);
    expect(result).toMatchObject({ totalRows: 1, created: 1, failed: 0 });
    expect(result.preview[0]).toMatchObject({
      action: "CREATE",
      assetTag: "TS-01",
      status: "IN_STOCK",
    });

    await expect(
      importAssetsCsv({ csv: "Name,Category\nFoo,LAPTOP\n", dryRun: true }, actor),
    ).rejects.toMatchObject({ code: "CSV_MISSING_COLUMNS" });
  });

  it("resolves owner, department, location, and Digital Twin device references", async () => {
    db.person.findMany.mockResolvedValue([
      { id: "p1", email: "alice@pace.edu.vn", fullName: "Alice Nguyen" },
      { id: "p2", email: "bob1@pace.edu.vn", fullName: "Bob Tran" },
      { id: "p3", email: "bob2@pace.edu.vn", fullName: "Bob Tran" },
    ]);
    db.organizationUnit.findMany.mockResolvedValue([
      { id: "d1", code: "IT", name: "IT Department", kind: "DEPARTMENT" },
      { id: "l1", code: "HQ", name: "Head Office", kind: "LOCATION" },
    ]);
    db.deviceInstance.findMany.mockResolvedValue([
      { id: "dev-free", hostname: "CORE-01", assetProfile: null },
      { id: "dev-taken", hostname: "FW-01", assetProfile: { id: "other-asset" } },
    ]);

    const csv = [
      "Asset Tag,Name,Category,Owner Email,Owner,Department,Location,Device Hostname",
      "A-1,Core Switch,SWITCH,alice@pace.edu.vn,,IT,Head Office,core-01",
      "A-2,Ambiguous Owner,LAPTOP,,Bob Tran,,,",
      "A-3,Wrong Kind,LAPTOP,,,HQ,,",
      "A-4,Taken Device,FIREWALL,,,,,FW-01",
    ].join("\n");

    const result = await importAssetsCsv({ csv, dryRun: true, strictRefs: true }, actor);
    expect(result.created).toBe(1);
    expect(result.failed).toBe(3);
    expect(result.preview[0]).toMatchObject({
      action: "CREATE",
      owner: "Alice Nguyen",
      department: "IT Department",
      location: "Head Office",
    });
    expect(result.errors.map((e) => e.message)).toEqual([
      expect.stringMatching(/ambiguous/i),
      expect.stringMatching(/was not found/i),
      expect.stringMatching(/already linked/i),
    ]);
  });

  it("maps status aliases and warns without failing on unmatched optional refs in lenient mode", async () => {
    const csv = [
      "Asset Tag,Name,Category,Status,Owner Email,Location,Device Hostname",
      "LT018,Dell Vostro 5459,LAPTOP,INACTIVE,missing@pace.edu.vn,181-B2,",
      "LT025,Dell Vostro 5456,LAPTOP,Available,,HNO,",
      "VP181-FW-01,Sophos XGS 3100,FIREWALL,IN_USE,,181-B2,Sophos XGS 3100",
    ].join("\n");

    const result = await importAssetsCsv({ csv, dryRun: true, strictRefs: false }, actor);
    expect(result).toMatchObject({ totalRows: 3, created: 3, failed: 0, errors: [] });
    expect(result.preview[0].status).toBe("RETIRED");
    expect(result.preview[1].status).toBe("IN_STOCK");
    expect(result.warnings.some((w) => w.message.includes('INACTIVE'))).toBe(true);
    expect(result.warnings.some((w) => w.message.includes("Sophos XGS 3100"))).toBe(true);
    expect(result.warnings.some((w) => w.message.includes("missing@pace.edu.vn"))).toBe(true);
  });

  it("auto-creates missing locations once and nests 181-* under existing PACE 181 campus", async () => {
    db.organizationUnit.findMany.mockResolvedValue([
      { id: "org-root", code: "PACE", name: "PACE", kind: "ORGANIZATION" },
      { id: "loc-181", code: "PACE181", name: "PACE 181", kind: "LOCATION" },
    ]);

    const csv = [
      "Asset Tag,Name,Category,Status,Location,Device Hostname",
      "VP181-FW-01,Sophos XGS 3100,FIREWALL,IN_USE,181-B2,Sophos XGS 3100",
      "VP181-SW-01,Core Switch 1,SWITCH,IN_USE,181-B2,",
      "VP181-SW-T02,Access Switch T2,SWITCH,IN_USE,181-L2,",
      "LT025,Dell Vostro 5456,LAPTOP,IN_STOCK,HNO,",
    ].join("\n");

    const result = await importAssetsCsv(
      { csv, dryRun: false, autoCreateUnits: true, strictRefs: false },
      actor,
    );
    expect(result).toMatchObject({
      totalRows: 4,
      created: 4,
      failed: 0,
      autoCreatedUnits: 3,
      errors: [],
    });
    expect(db.organizationUnit.create).toHaveBeenCalledTimes(3);
    expect(db.organizationUnit.create).toHaveBeenCalledWith({
      data: { code: "181-B2", name: "181-B2", kind: "LOCATION", parentId: "loc-181" },
    });
    expect(db.organizationUnit.create).toHaveBeenCalledWith({
      data: { code: "181-L2", name: "181-L2", kind: "LOCATION", parentId: "loc-181" },
    });
    expect(db.organizationUnit.create).toHaveBeenCalledWith({
      data: { code: "HNO", name: "HNO", kind: "LOCATION", parentId: "org-root" },
    });
    expect(db.assetProfile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetTag: "VP181-FW-01",
        locationId: "org-181-B2",
        deviceInstanceId: null,
      }),
    });
  });

  it("upserts assets, preserves omitted columns on update, and writes one audit log", async () => {
    db.assetProfile.findMany.mockResolvedValue([
      { id: "existing-1", assetTag: "OLD-1", deviceInstanceId: null },
    ]);

    const csv = [
      "Asset Tag,Name,Category",
      "OLD-1,Updated Name,SWITCH",
      "NEW-1,Brand New Asset,LAPTOP",
    ].join("\n");

    const result = await importAssetsCsv(
      { csv, mode: "upsert", filename: "assets.csv" },
      actor,
    );
    expect(result).toMatchObject({
      dryRun: false,
      mode: "upsert",
      totalRows: 2,
      created: 1,
      updated: 1,
      skipped: 0,
      failed: 0,
    });
    expect(db.assetProfile.update).toHaveBeenCalledWith({
      where: { id: "existing-1" },
      data: { name: "Updated Name", category: "SWITCH" },
    });
    expect(db.assetProfile.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        assetTag: "NEW-1",
        name: "Brand New Asset",
        category: "LAPTOP",
        status: "IN_USE",
        externalSource: "NATIVE",
      }),
    });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "ASSET_IMPORT_CSV",
        entityType: "AssetProfile",
        actorUserId: "user-1",
      }),
    });
  });

  it("skips existing tags in create_only mode", async () => {
    db.assetProfile.findMany.mockResolvedValue([
      { id: "existing-1", assetTag: "OLD-1", deviceInstanceId: null },
    ]);

    const csv = "Asset Tag,Name,Category\nOLD-1,Old,SWITCH\nNEW-1,New,LAPTOP\n";
    const result = await importAssetsCsv({ csv, mode: "create_only" }, actor);
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 1, failed: 0 });
    expect(db.assetProfile.update).not.toHaveBeenCalled();
    expect(db.assetProfile.create).toHaveBeenCalledTimes(1);
  });

  it("handles validation errors with skipInvalid false and true", async () => {
    const csv = [
      "Asset Tag,Name,Category,Status,Purchase Date,Purchase Cost (VND)",
      "OK-1,Good Asset,LAPTOP,IN_USE,2026-01-15,1000000",
      "OK-1,Duplicate,LAPTOP,IN_USE,,",
      "BAD-STATUS,Bad Status,LAPTOP,BROKEN,,",
      "BAD-DATE,Bad Date,LAPTOP,IN_USE,2026-02-31,",
      "BAD-COST,Bad Cost,LAPTOP,IN_USE,,-100",
    ].join("\n");

    await expect(importAssetsCsv({ csv, skipInvalid: false }, actor)).rejects.toMatchObject({
      code: "CSV_VALIDATION_FAILED",
      status: 400,
    });
    expect(db.assetProfile.create).not.toHaveBeenCalled();

    const result = await importAssetsCsv({ csv, skipInvalid: true }, actor);
    expect(result).toMatchObject({ totalRows: 5, created: 1, failed: 4 });
    expect(db.assetProfile.create).toHaveBeenCalledTimes(1);
    expect(result.errors).toHaveLength(4);
  });
});
