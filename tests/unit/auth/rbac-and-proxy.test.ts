import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { proxy } from "@/proxy";
import { canAccess, hasRole } from "@/server/auth/rbac";

const getSessionUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/server/auth/rbac")>("@/server/auth/rbac")),
  getSessionUser,
}));

describe("role matrix", () => {
  it("gives ADMIN everything and VIEWER read-only access", () => {
    expect(canAccess("ADMIN", "DELETE", "/api/admin/users/1")).toBe(true);
    expect(canAccess("VIEWER", "GET", "/api/inventory")).toBe(true);
    expect(canAccess("VIEWER", "POST", "/api/inventory")).toBe(false);
    expect(canAccess("VIEWER", "GET", "/admin/users")).toBe(false);
  });

  it("scopes analyst and engineer writes", () => {
    expect(canAccess("SOC_ANALYST", "POST", "/api/soc/approvals/1")).toBe(true);
    expect(canAccess("SOC_ANALYST", "POST", "/api/soc/ai/analyze")).toBe(true);
    expect(canAccess("SOC_ANALYST", "POST", "/api/soc/ai/remediation")).toBe(true);
    expect(canAccess("SOC_ANALYST", "POST", "/api/soc/ai/test")).toBe(false);
    expect(canAccess("SOC_ANALYST", "PATCH", "/api/tickets/1")).toBe(true);
    expect(canAccess("SOC_ANALYST", "POST", "/api/soc/rules")).toBe(false);
    expect(canAccess("SOC_ANALYST", "POST", "/api/racks")).toBe(false);
    expect(canAccess("IT_ENGINEER", "POST", "/api/racks")).toBe(true);
    expect(canAccess("IT_ENGINEER", "PUT", "/api/soc/devices/1")).toBe(true);
    expect(canAccess("IT_ENGINEER", "POST", "/api/soc/ai/remediation")).toBe(true);
    expect(canAccess("IT_ENGINEER", "POST", "/api/soc/ai/analyze")).toBe(false);
    expect(canAccess("IT_ENGINEER", "POST", "/api/soc/ai/test")).toBe(false);
    expect(canAccess("IT_ENGINEER", "POST", "/api/soc/approvals/1")).toBe(false);
    expect(canAccess("IT_ENGINEER", "POST", "/api/racks-other")).toBe(false);
    expect(canAccess("IT_ENGINEER", "GET", "/api/admin/audit")).toBe(false);
    expect(canAccess("VIEWER", "POST", "/api/soc/ai/remediation")).toBe(false);
    expect(hasRole("ADMIN", ["VIEWER"])).toBe(true);
    expect(hasRole("VIEWER", ["SOC_ANALYST"])).toBe(false);
  });
});

describe("proxy", () => {
  const call = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    proxy(new NextRequest(`http://app.test${path}`, { ...init, headers: { host: "app.test", ...init.headers } }));

  // Braces matter: a function returned from beforeEach is run as teardown.
  beforeEach(() => {
    getSessionUser.mockReset().mockResolvedValue(null);
  });

  it("returns 401 for APIs and redirects pages when signed out", async () => {
    expect((await call("/api/inventory")).status).toBe(401);
    const page = await call("/racks?tab=1");
    expect(page.headers.get("location")).toBe("http://app.test/login?redirect=%2Fracks%3Ftab%3D1");
  });

  it("limits privileged accounts without 2FA to the setup flow", async () => {
    getSessionUser.mockResolvedValue({ id: "u", role: "ADMIN", mustEnableTotp: true });
    expect((await call("/api/soc/cases")).status).toBe(403);
    expect((await call("/soc")).headers.get("location")).toBe("http://app.test/");
    expect((await call("/")).headers.get("x-middleware-next")).toBe("1");
    expect((await call("/api/auth/totp", { method: "POST" })).headers.get("x-middleware-next")).toBe("1");
    getSessionUser.mockResolvedValue({ id: "u", role: "ADMIN" });
    expect((await call("/api/soc/cases")).headers.get("x-middleware-next")).toBe("1");
  });

  it("leaves public and collector paths open", async () => {
    for (const path of ["/login", "/api/health/ready", "/favicon.ico"]) {
      expect((await call(path)).headers.get("x-middleware-next")).toBe("1");
    }
    const collector = await call("/api/discovery/collector/claim", {
      method: "POST",
      headers: { authorization: "Bearer token" },
    });
    expect(collector.headers.get("x-middleware-next")).toBe("1");
    const metricsIngest = await call("/api/soc/metrics/ingest", {
      method: "POST",
      headers: { authorization: "Bearer token" },
    });
    expect(metricsIngest.headers.get("x-middleware-next")).toBe("1");
    expect((await call("/api/soc/metrics/ingest", { method: "POST" })).status).toBe(401);
    expect((await call("/api/inventory", { headers: { authorization: "Bearer token" } })).status).toBe(401);
  });

  it("enforces roles, origin and availability", async () => {
    getSessionUser.mockResolvedValue({ role: "VIEWER" });
    expect((await call("/api/racks", { method: "POST" })).status).toBe(403);
    expect((await call("/api/racks")).headers.get("x-middleware-next")).toBe("1");
    expect(
      (await call("/api/auth/login", { method: "POST", headers: { origin: "http://evil.test" } })).status,
    ).toBe(403);
    getSessionUser.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    expect((await call("/api/racks")).status).toBe(503);
  });
});
