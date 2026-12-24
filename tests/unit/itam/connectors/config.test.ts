import { beforeEach, describe, expect, it, vi } from "vitest";

import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getPublicConnectorConfigs, saveConnectorConfig } from "@/server/itam/connectors/config";

const db = vi.hoisted(() => ({
  integrationConfig: { findUnique: vi.fn(), upsert: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const actor = { id: "u1", username: "admin" };
const stored = () => ({
  isEnabled: true,
  configJson: { baseUrl: "http://10.0.0.8/glpi" },
  secretsEnc: encryptSecret(JSON.stringify({ userToken: "stored-token" })),
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ENCRYPTION_KEY", "unit-test-encryption-key-0123456789abcdef");
  db.$transaction.mockImplementation((work: (tx: typeof db) => unknown) => work(db));
  db.integrationConfig.findUnique.mockImplementation(({ where }) => Promise.resolve(where.key === "glpi" ? stored() : null));
  db.integrationConfig.upsert.mockResolvedValue({ id: "cfg" });
});

describe("connector config", () => {
  it("returns flags instead of secrets", async () => {
    const view = await getPublicConnectorConfigs();
    expect(view.glpi).toMatchObject({ userTokenConfigured: true, appTokenConfigured: false, syncIntervalMinutes: 60 });
    expect(view.jira).toMatchObject({ apiTokenConfigured: false, isEnabled: false });
    expect(JSON.stringify(view)).not.toContain("stored-token");
  });

  it("keeps a blank secret, encrypted and absent from the audit log", async () => {
    await saveConnectorConfig("GLPI", { userToken: "", autoPushTickets: true }, actor);
    const { update } = db.integrationConfig.upsert.mock.calls[0][0];
    expect(update.secretsEnc).not.toContain("stored-token");
    expect(JSON.parse(decryptSecret(update.secretsEnc))).toEqual({ userToken: "stored-token" });
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain("stored-token");
  });

  it("never sends a stored secret to a new host", async () => {
    await expect(saveConnectorConfig("GLPI", { baseUrl: "https://evil.example.com" }, actor)).rejects.toMatchObject({
      code: "SECRET_REQUIRED",
    });
  });

  it.each(["http://169.254.169.254", "https://user:pw@glpi.example.com", "ftp://glpi"])("rejects %s", async (baseUrl) => {
    await expect(saveConnectorConfig("GLPI", { baseUrl }, actor)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
