import { beforeEach, describe, expect, it, vi } from "vitest";

import { listAuditLogs } from "@/server/admin/auditService";
import { getSettings, updateSettings } from "@/server/admin/settingsService";
import { createUser, deleteUser, listUsers, updateUser } from "@/server/admin/usersService";
import { decryptSecret, encryptSecret, verifyPassword } from "@/server/crypto";

const db = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
  });
  return {
    user: model(),
    userSession: model(),
    integrationConfig: model(),
    auditLog: model(),
    $transaction: vi.fn(),
  };
});

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

const actor = { id: "admin-1", username: "root", email: "r@example.com", name: "Root", role: "ADMIN" as const };
const admin = { id: "admin-2", username: "other", name: "Other", role: "ADMIN", isActive: true };

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("ENCRYPTION_KEY", "unit-test-encryption-key-0123456789abcdef");
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("usersService guards", () => {
  it.each([{ isActive: false }, { role: "VIEWER" }])("blocks changing your own account: %o", async (change) => {
    await expect(updateUser(actor.id, change, actor)).rejects.toMatchObject({ code: "SELF_LOCKOUT" });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("blocks deleting your own account", async () => {
    await expect(deleteUser(actor.id, actor)).rejects.toMatchObject({ code: "SELF_LOCKOUT" });
    expect(db.user.delete).not.toHaveBeenCalled();
  });

  it("protects the last active administrator", async () => {
    db.user.findUnique.mockResolvedValue(admin);
    db.user.count.mockResolvedValue(0);
    await expect(updateUser(admin.id, { isActive: false }, actor)).rejects.toMatchObject({ code: "LAST_ADMIN" });
    await expect(updateUser(admin.id, { role: "VIEWER" }, actor)).rejects.toMatchObject({ code: "LAST_ADMIN" });
    await expect(deleteUser(admin.id, actor)).rejects.toMatchObject({ code: "LAST_ADMIN" });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.$transaction).toHaveBeenLastCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
  });

  it.each([{ isActive: false }, { newPassword: "a-long-new-password" }])("revokes sessions on %o", async (change) => {
    db.user.findUnique.mockResolvedValue(admin);
    db.user.count.mockResolvedValue(1);
    db.user.update.mockResolvedValue(admin);
    await updateUser(admin.id, change, actor);
    expect(db.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: admin.id, revokedAt: null } }),
    );
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain("a-long-new-password");
  });

  it("hashes new passwords and never selects the hash", async () => {
    db.user.create.mockResolvedValue({ ...admin, id: "new" });
    const input = { username: "New.User", email: "N@Example.com", name: "New", role: "VIEWER", password: "0123456789" };
    await createUser(input, actor);
    const { data, select } = db.user.create.mock.calls[0][0];
    expect(data).toMatchObject({ username: "new.user", email: "n@example.com" });
    expect(data.password).toBeUndefined();
    expect(verifyPassword("0123456789", data.passwordHash)).toBe(true);
    expect(select.passwordHash).toBeUndefined();
    await listUsers();
    expect(db.user.findMany.mock.calls[0][0].select.passwordHash).toBeUndefined();
    await expect(createUser({ ...input, password: "short" }, actor)).rejects.toThrow();
  });
});

describe("settingsService secrets", () => {
  const wazuh = { managerUrl: "https://wazuh.example.com:55000", apiUser: "api", indexerUrl: "", indexerUser: "" };
  const row = (key: string, configJson: object, secrets: object) => ({
    key,
    configJson,
    secretsEnc: encryptSecret(JSON.stringify(secrets)),
    isEnabled: true,
  });
  const stored = () => JSON.parse(decryptSecret(db.integrationConfig.upsert.mock.calls[0][0].update.secretsEnc));

  beforeEach(() => db.integrationConfig.findMany.mockResolvedValue([]));

  it("encrypts new secrets and keeps them out of config and audit", async () => {
    await updateSettings({ wazuh: { ...wazuh, apiPassword: "s3cret-value" } }, actor);
    const { update } = db.integrationConfig.upsert.mock.calls[0][0];
    expect(update.secretsEnc).toMatch(/^enc:v1:/);
    expect(stored()).toEqual({ apiPassword: "s3cret-value" });
    expect(JSON.stringify(update.configJson)).not.toContain("s3cret-value");
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain("s3cret-value");
  });

  it("preserves blank secrets and clears only when asked", async () => {
    db.integrationConfig.findUnique.mockResolvedValue(
      row("wazuh", wazuh, { apiPassword: "keep-me", indexerPassword: "drop-me" }),
    );
    await updateSettings({ wazuh: { ...wazuh, apiPassword: "", clearIndexerPassword: true } }, actor);
    expect(stored()).toEqual({ apiPassword: "keep-me" });
  });

  it("discards the LLM key when the endpoint changes", async () => {
    db.integrationConfig.findUnique.mockResolvedValue(
      row("llm", { enabled: true, provider: "ANTHROPIC", baseUrl: "" }, { apiKey: "sk-old" }),
    );
    await updateSettings(
      { llm: { enabled: true, provider: "OPENAI_COMPAT", baseUrl: "http://ollama.example.com:11434/v1" } },
      actor,
    );
    expect(db.integrationConfig.upsert.mock.calls[0][0].update.secretsEnc).toBeNull();
  });

  it("refuses to drop secrets it cannot decrypt", async () => {
    db.integrationConfig.findUnique.mockResolvedValue({ ...row("wazuh", wazuh, {}), secretsEnc: "enc:v1:bad" });
    await expect(updateSettings({ wazuh }, actor)).rejects.toMatchObject({ code: "SECRETS_UNREADABLE" });
    expect(db.integrationConfig.upsert).not.toHaveBeenCalled();
  });

  it("returns only Configured flags, never plaintext or ciphertext", async () => {
    const rows = [
      row("wazuh", wazuh, { apiPassword: "plain-api" }),
      row("llm", { provider: "ANTHROPIC", apiKey: "stray-plaintext" }, { apiKey: "plain-llm" }),
      row("notifications", {}, { webhookUrl: "https://hooks.example.com/services/plain-hook" }),
    ];
    db.integrationConfig.findMany.mockResolvedValue(rows);
    const result = await getSettings();
    expect(result.wazuh).toMatchObject({ apiPasswordConfigured: true, indexerPasswordConfigured: false });
    expect(result.llm).toMatchObject({ apiKeyConfigured: true });
    expect(result.notifications).toMatchObject({ webhookUrlConfigured: true });
    expect(result.smtp).toMatchObject({ saved: false, allowSelfSigned: false });
    const json = JSON.stringify(result);
    for (const leak of ["plain-api", "plain-llm", "plain-hook", "stray-plaintext", "enc:v1:"]) {
      expect(json).not.toContain(leak);
    }
  });

  it.each([
    { wazuh: { ...wazuh, managerUrl: "http://169.254.169.254/latest" } },
    { wazuh: { ...wazuh, managerUrl: "https://user:pw@wazuh.example.com" } },
    { notifications: { webhookUrl: "http://127.0.0.1/hook" } },
    { smtp: { host: "100.100.100.200" } },
    {},
  ])("rejects unsafe or empty input %o", async (input) => {
    await expect(updateSettings(input, actor)).rejects.toThrow();
    expect(db.integrationConfig.upsert).not.toHaveBeenCalled();
  });
});

describe("auditService", () => {
  it("paginates, filters and redacts credential-like values", async () => {
    db.auditLog.findMany.mockResolvedValue([{ id: "1", beforeJson: null, afterJson: { apiKey: "leak", name: "ok" } }]);
    db.auditLog.count.mockResolvedValue(21);
    const result = await listAuditLogs({ page: "3", limit: "10", entityType: "User", search: "adm" });
    expect(db.auditLog.findMany.mock.calls[0][0]).toMatchObject({ skip: 20, take: 10, where: { entityType: "User" } });
    expect(result.total).toBe(21);
    expect(result.items[0].afterJson).toEqual({ apiKey: "[redacted]", name: "ok" });
    await expect(listAuditLogs({ limit: "1000" })).rejects.toThrow();
  });
});
