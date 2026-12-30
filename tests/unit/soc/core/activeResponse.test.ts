import { beforeEach, describe, expect, it, vi } from "vitest";

import { executeApprovedAction, isIpOrCidr, isProtectedTarget } from "@/server/soc/activeResponseService";

const loadIntegrationMock = vi.hoisted(() => vi.fn());
const wazuhFetchMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/soc/wazuhClient", () => ({
  loadIntegration: (...args: unknown[]) => loadIntegrationMock(...args),
  wazuhFetch: (...args: unknown[]) => wazuhFetchMock(...args),
}));

beforeEach(() => {
  loadIntegrationMock.mockReset().mockResolvedValue(null);
  wazuhFetchMock.mockReset().mockResolvedValue({ data: {} });
});

describe("activeResponseService", () => {
  it("protects loopback, gateways, management server, and custom allowlist entries", () => {
    expect(isProtectedTarget("127.0.0.1")).toBe(true);
    expect(isProtectedTarget("::1")).toBe(true);
    expect(isProtectedTarget("192.168.250.20")).toBe(true);
    expect(isProtectedTarget("192.168.1.1")).toBe(true);
    expect(isProtectedTarget("10.10.0.1")).toBe(true);
    expect(isProtectedTarget("203.0.113.55", ["203.0.113.55"])).toBe(true);
    expect(isProtectedTarget("203.0.113.55", ["198.51.100.1"])).toBe(false);
    expect(isProtectedTarget("")).toBe(true);
  });

  it("stays QUEUED_MANUAL in dry-run mode or unsupported action types", async () => {
    await expect(
      executeApprovedAction({
        actionType: "ISOLATE_HOST",
        targetLabel: "web01",
        payloadJson: { agentId: "001" },
      }),
    ).resolves.toMatchObject({ status: "QUEUED_MANUAL", executed: false });

    await expect(
      executeApprovedAction(
        { actionType: "RESTART_AGENT", targetLabel: "web01", payloadJson: { agentId: "001" } },
        { mode: "dry_run" },
      ),
    ).resolves.toMatchObject({ status: "QUEUED_MANUAL", executed: false });
    expect(wazuhFetchMock).not.toHaveBeenCalled();
  });

  it("dispatches RESTART_AGENT in live mode and handles failures safely", async () => {
    const ok = await executeApprovedAction(
      { actionType: "RESTART_AGENT", targetLabel: "web01", payloadJson: { agentId: "001" } },
      { mode: "live", fetchFn: wazuhFetchMock },
    );
    expect(ok).toMatchObject({ status: "EXECUTED", executed: true });
    expect(wazuhFetchMock).toHaveBeenCalledWith("/agents/001/restart", { method: "PUT" });

    wazuhFetchMock.mockRejectedValueOnce(new Error("timeout"));
    const fail = await executeApprovedAction(
      { actionType: "RESTART_AGENT", targetLabel: "web01", payloadJson: { agentId: "001" } },
      { mode: "live", fetchFn: wazuhFetchMock },
    );
    expect(fail).toMatchObject({ status: "FAILED", executed: false });
  });

  it("validates BLOCK_IP targets against IP syntax and allowlist before calling Wazuh", async () => {
    const badIp = await executeApprovedAction(
      { actionType: "BLOCK_IP", targetLabel: "not-an-ip", payloadJson: { agentId: "001", srcIp: "not-an-ip" } },
      { mode: "live", fetchFn: wazuhFetchMock },
    );
    expect(badIp).toMatchObject({ status: "QUEUED_MANUAL", executed: false });

    const protectedRes = await executeApprovedAction(
      { actionType: "BLOCK_IP", targetLabel: "192.168.250.20", payloadJson: { agentId: "001", srcIp: "192.168.250.20" } },
      { mode: "live", fetchFn: wazuhFetchMock },
    );
    expect(protectedRes).toMatchObject({ status: "BLOCKED_ALLOWLIST", executed: false });
    expect(wazuhFetchMock).not.toHaveBeenCalled();

    const blocked = await executeApprovedAction(
      { actionType: "BLOCK_IP", targetLabel: "198.51.100.44", payloadJson: { agentId: "002", srcIp: "198.51.100.44" } },
      { mode: "live", fetchFn: wazuhFetchMock },
    );
    // Wazuh 5.0 removed PUT /active-response, so nothing may be sent and nothing may claim success.
    expect(blocked).toMatchObject({ status: "QUEUED_MANUAL", executed: false });
    expect(wazuhFetchMock).not.toHaveBeenCalled();
  });

  it("protects CIDR ranges, IPv4-mapped IPv6 and fails safe on a bad entry", () => {
    expect(isProtectedTarget("192.168.250.77", ["192.168.250.0/24"])).toBe(true);
    expect(isProtectedTarget("192.168.251.77", ["192.168.250.0/24"])).toBe(false);
    expect(isProtectedTarget("::ffff:192.168.250.20")).toBe(true);
    expect(isProtectedTarget("::ffff:c0a8:fa14")).toBe(true);
    expect(isProtectedTarget("2001:db8::5", ["2001:db8::/32"])).toBe(true);
    expect(isProtectedTarget("203.0.113.5", ["not-an-ip"])).toBe(true);
    expect(isIpOrCidr("10.0.0.0/33")).toBe(false);
    expect(isIpOrCidr("0.0.0.0/0")).toBe(false);
  });
});
