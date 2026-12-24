import { beforeEach, describe, expect, it, vi } from "vitest";

import { decryptSecret } from "@/server/crypto";
import {
  createLicense,
  createOrganizationUnit,
  createTicket,
  deleteOrganizationUnit,
  exportAssetsCsv,
  listLicenses,
  listOrganizationUnits,
  ticketTimestamps,
  updateLicense,
  updateOrganizationUnit,
  updateTicket,
} from "@/server/itam";

const db = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  });
  const client = {
    organizationUnit: model(),
    person: model(),
    assetProfile: model(),
    contract: model(),
    softwareLicense: model(),
    itTicket: model(),
    socCase: model(),
    deviceInstance: model(),
    user: model(),
    auditLog: model(),
    $transaction: vi.fn(),
  };
  return client;
});

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const actor = { id: "user-1", username: "engineer" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ENCRYPTION_KEY", "unit-test-encryption-key-0123456789abcdef");
  vi.stubEnv("JWT_SECRET", "unit-test-jwt-secret-0123456789abcdef");
  db.$transaction.mockImplementation((work: (tx: typeof db) => unknown) => work(db));
});

describe("organization units", () => {
  const units = [
    { id: "root", parentId: null },
    { id: "child", parentId: "root" },
    { id: "grandchild", parentId: "child" },
  ];

  beforeEach(() => {
    db.organizationUnit.findUnique.mockResolvedValue({ id: "root", kind: "ORGANIZATION", parentId: null });
    db.organizationUnit.findMany.mockResolvedValue(units);
  });

  it.each([
    ["root", "ORG_SELF_PARENT"],
    ["grandchild", "ORG_CYCLE"],
    ["ghost", "PARENT_NOT_FOUND"],
  ])("rejects parent %s with %s", async (parentId, code) => {
    await expect(updateOrganizationUnit("root", { parentId }, actor)).rejects.toMatchObject({ code });
    expect(db.organizationUnit.update).not.toHaveBeenCalled();
  });

  it("creates under a valid parent and audits it", async () => {
    db.organizationUnit.create.mockResolvedValue({ id: "new" });
    await createOrganizationUnit({ code: "IT", name: "IT", kind: "DEPARTMENT", parentId: "child" }, actor);
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: "ORG_UNIT_CREATE", entityId: "new", actorUserId: "user-1" }),
    });
  });

  it("refuses to delete a referenced unit unless detaching", async () => {
    db.organizationUnit.count.mockResolvedValue(1);
    db.person.count.mockResolvedValue(0);
    db.assetProfile.count.mockResolvedValue(2);
    db.contract.count.mockResolvedValue(0);

    await expect(deleteOrganizationUnit("root", actor)).rejects.toMatchObject({ status: 409 });
    expect(db.organizationUnit.delete).not.toHaveBeenCalled();

    await deleteOrganizationUnit("root", actor, { detach: true });
    expect(db.organizationUnit.updateMany).toHaveBeenCalledWith({
      where: { parentId: "root" },
      data: { parentId: null },
    });
    expect(db.organizationUnit.delete).toHaveBeenCalledWith({ where: { id: "root" } });
  });

  it("counts real agent state only and rolls it up without duplicates", async () => {
    const linked = (id: string, orgUnitId: string, locationId: string | null, agentStatus: string | null) => ({
      id,
      orgUnitId,
      locationId,
      deviceInstanceId: `dev-${id}`,
      deviceInstance: { socLink: agentStatus ? { agentStatus } : null },
    });
    db.assetProfile.findMany.mockResolvedValue([
      linked("a", "child", "grandchild", "active"),
      linked("b", "child", null, "disconnected"),
      linked("c", "child", null, null),
    ]);
    db.person.findMany.mockResolvedValue([{ id: "p", departmentId: "grandchild", locationId: null }]);

    const { items, tree } = await listOrganizationUnits();
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    expect(byId.child).toMatchObject({ assetCount: 3, activeDeviceCount: 1, offlineDeviceCount: 1 });
    expect(byId.root.assetCount).toBe(0);
    expect(byId.root.subtree).toEqual({
      assetCount: 3,
      personCount: 1,
      activeDeviceCount: 1,
      offlineDeviceCount: 1,
    });
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].children[0].id).toBe("grandchild");
  });
});

describe("asset CSV export", () => {
  it("neutralizes formula injection in every text cell", async () => {
    db.assetProfile.findMany.mockResolvedValue([
      {
        assetTag: "=HYPERLINK(\"http://evil\")",
        name: "+SUM(A1)",
        category: "-2+3",
        status: "IN_USE",
        serialNumber: "@cmd",
        manufacturer: "\tTab",
        modelName: "Laptop, 14\"",
        owner: { fullName: "Nguyễn Văn A", email: "a@example.test" },
        orgUnit: null,
        location: null,
        purchaseDate: new Date("2026-01-02T00:00:00Z"),
        warrantyExpiry: null,
        purchaseCostVnd: 25_000_000,
        externalSource: "NATIVE",
        deviceInstance: null,
        notes: null,
      },
    ]);
    const csv = await exportAssetsCsv();
    expect(csv).toContain("\"'=HYPERLINK(\"\"http://evil\"\")\"");
    for (const cell of ["\"'+SUM(A1)\"", "\"'-2+3\"", "\"'@cmd\"", "\"'\tTab\"", "\"Laptop, 14\"\"\""]) {
      expect(csv).toContain(cell);
    }
    expect(csv).toContain("Nguyễn Văn A");
    expect(csv).toContain("2026-01-02,,25000000");
  });
});

describe("software licenses", () => {
  const key = "AAAA-BBBB-CCCC";
  const stored = { id: "lic", expiryDate: null, seatsTotal: 5, seatsUsed: 1 };

  it("encrypts the key and never returns or audits it", async () => {
    db.softwareLicense.create.mockImplementation(({ data }) => Promise.resolve({ ...stored, ...data }));
    const result = await createLicense({ name: "Office", vendor: "Microsoft", licenseKey: key }, actor);

    const saved: string = db.softwareLicense.create.mock.calls[0][0].data.licenseKeyEnc;
    expect(saved).not.toContain(key);
    expect(decryptSecret(saved)).toBe(key);
    expect(result).toMatchObject({ licenseKeyConfigured: true });
    expect(result).not.toHaveProperty("licenseKeyEnc");
    const audit = JSON.stringify(db.auditLog.create.mock.calls);
    expect(audit).not.toContain(key);
    expect(audit).not.toContain(saved);
  });

  it("redacts list results", async () => {
    db.softwareLicense.findMany.mockResolvedValue([{ ...stored, licenseKeyEnc: "enc:v1:secret" }]);
    const [license] = await listLicenses();
    expect(license.licenseKeyConfigured).toBe(true);
    expect(JSON.stringify(license)).not.toContain("enc:v1");
  });

  it("keeps the stored key on a blank value and clears it on null", async () => {
    db.softwareLicense.findUnique.mockResolvedValue({ ...stored, licenseKeyEnc: "enc:v1:old" });
    db.softwareLicense.update.mockResolvedValue({ ...stored, licenseKeyEnc: null });

    await updateLicense("lic", { licenseKey: "" }, actor);
    expect(db.softwareLicense.update.mock.calls[0][0].data.licenseKeyEnc).toBeUndefined();
    await updateLicense("lic", { licenseKey: null }, actor);
    expect(db.softwareLicense.update.mock.calls[1][0].data.licenseKeyEnc).toBeNull();
  });

  it("rejects more used seats than total", async () => {
    db.softwareLicense.findUnique.mockResolvedValue({ ...stored, licenseKeyEnc: null });
    await expect(updateLicense("lic", { seatsUsed: 6 }, actor)).rejects.toMatchObject({ code: "INVALID_SEATS" });
  });
});

describe("ticket status timestamps", () => {
  const earlier = new Date("2026-01-01T00:00:00Z");
  const now = new Date("2026-02-01T00:00:00Z");

  it("follows resolve, close and reopen transitions", () => {
    expect(ticketTimestamps("RESOLVED", undefined, now)).toEqual({ resolvedAt: now, closedAt: null });
    expect(ticketTimestamps("CLOSED", { resolvedAt: earlier, closedAt: null }, now)).toEqual({
      resolvedAt: earlier,
      closedAt: now,
    });
    expect(ticketTimestamps("CLOSED", undefined, now)).toEqual({ resolvedAt: now, closedAt: now });
    expect(ticketTimestamps("RESOLVED", { resolvedAt: earlier, closedAt: earlier }, now)).toEqual({
      resolvedAt: earlier,
      closedAt: null,
    });
    expect(ticketTimestamps("IN_PROGRESS", { resolvedAt: earlier, closedAt: earlier }, now)).toEqual({
      resolvedAt: null,
      closedAt: null,
    });
  });

  it("stamps on a status change only", async () => {
    db.itTicket.findUnique.mockResolvedValue({ status: "RESOLVED", resolvedAt: earlier, closedAt: null });
    db.itTicket.update.mockResolvedValue({ id: "t" });

    await updateTicket("t", { status: "RESOLVED", title: "Same status" }, actor);
    expect(db.itTicket.update.mock.calls[0][0].data).not.toHaveProperty("resolvedAt");
    await updateTicket("t", { status: "CLOSED" }, actor);
    expect(db.itTicket.update.mock.calls[1][0].data).toMatchObject({
      resolvedAt: earlier,
      closedAt: expect.any(Date),
    });
  });

  it("records the creator and rejects script links", async () => {
    db.itTicket.create.mockResolvedValue({ id: "t" });
    const base = { title: "Printer", description: "Broken" };
    await createTicket(base, actor);
    expect(db.itTicket.create.mock.calls[0][0].data).toMatchObject({ createdById: "user-1", resolvedAt: null });
    await expect(createTicket({ ...base, externalUrl: "javascript:alert(1)" }, actor)).rejects.toMatchObject({
      status: 400,
    });
  });
});
