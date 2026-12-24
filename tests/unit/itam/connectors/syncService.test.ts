import { beforeEach, describe, expect, it, vi } from "vitest";

import { mapAssetStatus, runItamSync } from "@/server/itam/connectors/syncService";
import type { ExternalAssetRecord, ItamConnector } from "@/server/itam/connectors/types";

const db = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  });
  const client = {
    organizationUnit: model(),
    person: model(),
    assetProfile: model(),
    itTicket: model(),
    itamSyncRun: model(),
    auditLog: model(),
    $transaction: vi.fn(),
  };
  return client;
});

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const asset: ExternalAssetRecord = {
  externalId: "Computer:7",
  assetTag: "PACE-007",
  name: "External name",
  category: "Computer",
  serialNumber: "SN7",
  ownerEmail: "an@pace.edu.vn",
  departmentName: "IT",
  warrantyExpiry: "2027-01-01",
};
const nativeAsset = {
  id: "asset-1",
  assetTag: "PACE-007",
  name: "Native name",
  category: "Desktop",
  status: "IN_USE",
  serialNumber: null,
  ownerId: null,
  orgUnitId: null,
  locationId: null,
  warrantyExpiry: null,
  deviceInstanceId: "device-1",
  externalSource: "NATIVE",
  externalId: null,
};

function connector(overrides: Partial<ItamConnector> = {}): ItamConnector {
  return {
    source: "GLPI",
    testConnection: vi.fn(),
    pullAssets: vi.fn().mockResolvedValue([asset]),
    pushAsset: vi.fn(),
    createTicket: vi.fn().mockResolvedValue({ externalId: "41", url: "https://glpi.example.com/41" }),
    getTicketStatus: vi.fn().mockResolvedValue({ status: "RESOLVED" }),
    ...overrides,
  };
}

const writes = () =>
  Object.values(db).flatMap((model) =>
    typeof model === "function" ? [] : [model.create, model.update, model.updateMany].flatMap((fn) => fn.mock.calls),
  );
const openTicket = { id: "t1", ticketNumber: 1, title: "T", description: "D", priority: "HIGH", status: "OPEN" };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work: (tx: typeof db) => unknown) => work(db));
  db.itamSyncRun.create.mockResolvedValue({ id: "run-1" });
  db.organizationUnit.create.mockResolvedValue({ id: "unit-1" });
  db.person.create.mockResolvedValue({ id: "person-1" });
  db.itTicket.updateMany.mockResolvedValue({ count: 1 });
  db.itTicket.findMany.mockImplementation(({ where }) =>
    Promise.resolve(where.externalId === null ? [openTicket] : [{ ...openTicket, id: "t2", externalId: "9" }]),
  );
});

describe("runItamSync", () => {
  it("previews without writing anything", async () => {
    db.assetProfile.findUnique.mockResolvedValue(nativeAsset);
    const external = connector();
    const result = await runItamSync(
      { connector: "GLPI", direction: "BOTH", dryRun: true },
      { connector: external, autoPushTickets: true },
    );

    expect(writes()).toEqual([]);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(external.createTicket).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      runId: null,
      status: "SUCCEEDED",
      pulledCount: 1,
      pushedCount: 0,
      summary: { assetsUpdated: 1, peopleCreated: 1, unitsCreated: 1, ticketsPushed: 1, ticketStatusUpdates: 1 },
    });
  });

  it("enriches a tag-matched asset and preserves the Digital Twin link", async () => {
    db.assetProfile.findUnique.mockResolvedValue(nativeAsset);
    const result = await runItamSync({ connector: "GLPI", direction: "PULL" }, { connector: connector() });

    const { data } = db.assetProfile.update.mock.calls[0][0];
    expect(data).toMatchObject({
      serialNumber: "SN7",
      ownerId: "person-1",
      orgUnitId: "unit-1",
      warrantyExpiry: new Date("2027-01-01"),
      externalSource: "GLPI",
      externalId: "Computer:7",
    });
    expect(data).not.toHaveProperty("deviceInstanceId");
    expect(data).not.toHaveProperty("name");
    expect(db.assetProfile.create).not.toHaveBeenCalled();
    expect(db.itamSyncRun.update.mock.calls[0][0].data).toMatchObject({ status: "SUCCEEDED", pulledCount: 1 });
    expect(db.auditLog.create).toHaveBeenCalledOnce();
    expect(result.runId).toBe("run-1");
  });

  it("creates unknown assets", async () => {
    await runItamSync({ connector: "GLPI", direction: "PULL" }, { connector: connector() });
    expect(db.assetProfile.create.mock.calls[0][0].data).toMatchObject({
      assetTag: "PACE-007",
      externalSource: "GLPI",
      externalId: "Computer:7",
    });
  });

  it("pushes open tickets and pulls linked statuses", async () => {
    const result = await runItamSync(
      { connector: "GLPI", direction: "PUSH" },
      { connector: connector(), autoPushTickets: true },
    );
    expect(result).toMatchObject({ pushedCount: 1, errorCount: 0 });
    expect(db.itTicket.update).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { externalId: "41", externalUrl: "https://glpi.example.com/41" },
    });
    expect(db.itTicket.update.mock.calls[0][0].data).toMatchObject({ status: "RESOLVED" });
  });

  it("does not create tickets unless auto push is enabled", async () => {
    const external = connector();
    await runItamSync({ connector: "GLPI", direction: "PUSH" }, { connector: external, autoPushTickets: false });
    expect(external.createTicket).not.toHaveBeenCalled();
  });

  it("records a failed run without leaking unexpected errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const external = connector({ pullAssets: vi.fn().mockRejectedValue(new Error("password=hunter2")) });
    const result = await runItamSync({ connector: "GLPI", direction: "PULL" }, { connector: external });
    expect(result.status).toBe("FAILED");
    expect(result.error).not.toContain("hunter2");
    expect(db.itamSyncRun.update.mock.calls[0][0].data).toMatchObject({ status: "FAILED" });
  });

  it("refuses to overlap a running sync", async () => {
    db.itamSyncRun.findFirst.mockResolvedValue({ id: "other" });
    await expect(
      runItamSync({ connector: "GLPI", direction: "PULL" }, { connector: connector() }),
    ).rejects.toMatchObject({ code: "SYNC_IN_PROGRESS" });
  });

  it("maps external asset states conservatively", () => {
    expect(mapAssetStatus("In stock")).toBe("IN_STOCK");
    expect(mapAssetStatus("In use")).toBe("IN_USE");
    expect(mapAssetStatus("Inactive")).toBeUndefined();
    expect(mapAssetStatus(undefined)).toBeUndefined();
  });
});
