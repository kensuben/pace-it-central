import { beforeEach, describe, expect, it, vi } from "vitest";

import { linkDeviceManually, unlinkDevice } from "@/server/soc/deviceReconciliationService";

const db = vi.hoisted(() => {
  const client = {
    integrationConfig: { findUnique: vi.fn(async () => null) },
    deviceInstance: { findUnique: vi.fn() },
    deviceSocLink: { findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(), delete: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation(async (run: (tx: typeof client) => unknown) => run(client));
  return client;
});

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const actor = { id: "u1", username: "engineer" };

beforeEach(() => {
  vi.clearAllMocks();
  // Wazuh unconfigured: no network access.
  vi.stubEnv("WAZUH_API_URL", "");
  vi.stubEnv("WAZUH_MANAGER_URL", "");
  db.deviceInstance.findUnique.mockResolvedValue({ id: "d1", scenarioId: "s1" });
  db.deviceSocLink.create.mockResolvedValue({ id: "new" });
});

describe("device link mutations", () => {
  it("replaces stale links on both sides and audits", async () => {
    db.deviceSocLink.findMany.mockResolvedValue([{ deviceInstanceId: "d1", wazuhAgentId: "009", matchMethod: "IP" }]);
    await linkDeviceManually("d1", "001", actor);
    expect(db.deviceSocLink.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ deviceInstanceId: "d1" }, { wazuhAgentId: "001" }] },
    });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: "SOC_DEVICE_LINKED", scenarioId: "s1" });
  });

  it("rejects invalid agent IDs and unknown devices without writing", async () => {
    await expect(linkDeviceManually("d1", "1;rm", actor)).rejects.toMatchObject({ status: 400 });
    db.deviceInstance.findUnique.mockResolvedValue(null);
    await expect(linkDeviceManually("nope", "001", actor)).rejects.toMatchObject({ status: 404 });
    expect(db.deviceSocLink.create).not.toHaveBeenCalled();
  });

  it("returns 404 when unlinking a missing link", async () => {
    db.deviceSocLink.findUnique.mockResolvedValue(null);
    await expect(unlinkDevice("gone", actor)).rejects.toMatchObject({ status: 404 });
    expect(db.deviceSocLink.delete).not.toHaveBeenCalled();
  });
});
