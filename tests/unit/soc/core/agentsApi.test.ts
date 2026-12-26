import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAuthMock = vi.fn();
const requireRoleMock = vi.fn();
const wazuhFetchMock = vi.fn();
const wazuhFetchTextMock = vi.fn();
const listGroupsMock = vi.fn();
const listAgentsMock = vi.fn();
const auditCreateMock = vi.fn();

vi.mock("@/server/auth", () => ({
  requireAuth: (...args: unknown[]) => requireAuthMock(...args),
  requireRole: (...args: unknown[]) => requireRoleMock(...args),
}));

vi.mock("@/server/soc/wazuhClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/soc/wazuhClient")>();
  return {
    ...original,
    wazuhFetch: (...args: unknown[]) => wazuhFetchMock(...args),
    wazuhFetchText: (...args: unknown[]) => wazuhFetchTextMock(...args),
    listGroups: (...args: unknown[]) => listGroupsMock(...args),
    listAgents: (...args: unknown[]) => listAgentsMock(...args),
    getWazuhManagerSettings: vi.fn().mockResolvedValue({ url: "https://wazuh.manager:55000", username: "u", password: "p" }),
  };
});

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    auditLog: { create: (...args: unknown[]) => auditCreateMock(...args) },
  }),
}));

import { POST as agentsPost } from "@/app/api/soc/agents/route";
import { DELETE as groupsDelete, PUT as groupsPut } from "@/app/api/soc/agents/groups/route";

describe("Wazuh Agents & Groups API validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAuthMock.mockResolvedValue({ id: "u1", role: "ADMIN" });
    requireRoleMock.mockResolvedValue({ id: "u1", role: "ADMIN" });
    auditCreateMock.mockResolvedValue({});
  });

  it("refuses deleting the protected manager node (000)", async () => {
    const req = new Request("http://localhost/api/soc/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", agentId: "000" }),
    });
    const res = await agentsPost(req);
    expect(res.status).toBe(400);
    expect(wazuhFetchMock).not.toHaveBeenCalled();
  });

  it("assigns an agent to a valid group and writes audit log", async () => {
    wazuhFetchMock.mockResolvedValue({ data: {} });
    const req = new Request("http://localhost/api/soc/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "assign-group", agentId: "001", groupId: "linux-servers" }),
    });
    const res = await agentsPost(req);
    expect(res.status).toBe(200);
    expect(wazuhFetchMock).toHaveBeenCalledWith("/agents/001/group/linux-servers", { method: "PUT" });
    expect(auditCreateMock).toHaveBeenCalledTimes(1);
  });

  it("refuses deleting the default Wazuh group", async () => {
    const req = new Request("http://localhost/api/soc/agents/groups?groupId=default", { method: "DELETE" });
    const res = await groupsDelete(req);
    expect(res.status).toBe(400);
    expect(wazuhFetchMock).not.toHaveBeenCalled();
  });

  it("validates agent.conf XML wrapper and sends raw XML on PUT", async () => {
    const badReq = new Request("http://localhost/api/soc/agents/groups", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupId: "linux-servers", xml: "<invalid/>" }),
    });
    const badRes = await groupsPut(badReq);
    expect(badRes.status).toBe(400);

    wazuhFetchMock.mockResolvedValue({ data: {} });
    const xml = "<agent_config><syscheck><disabled>no</disabled></syscheck></agent_config>";
    const goodReq = new Request("http://localhost/api/soc/agents/groups", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupId: "linux-servers", xml }),
    });
    const goodRes = await groupsPut(goodReq);
    expect(goodRes.status).toBe(200);
    expect(wazuhFetchMock).toHaveBeenCalledWith("/groups/linux-servers/configuration", {
      method: "PUT",
      contentType: "application/xml",
      rawBody: xml,
    });
  });
});
