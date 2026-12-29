import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requireAuthMock = vi.fn();
const requireRoleMock = vi.fn();
const listEnrollmentTokensMock = vi.fn();
const createEnrollmentTokenMock = vi.fn();
const deleteEnrollmentTokenMock = vi.fn();
const auditCreateMock = vi.fn();
const auditFindManyMock = vi.fn();

vi.mock("@/server/auth", () => ({
  requireAuth: (...args: unknown[]) => requireAuthMock(...args),
  requireRole: (...args: unknown[]) => requireRoleMock(...args),
}));

vi.mock("@/server/soc/wazuhClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/soc/wazuhClient")>();
  return {
    ...original,
    listEnrollmentTokens: (...args: unknown[]) => listEnrollmentTokensMock(...args),
    createEnrollmentToken: (...args: unknown[]) => createEnrollmentTokenMock(...args),
    deleteEnrollmentToken: (...args: unknown[]) => deleteEnrollmentTokenMock(...args),
  };
});

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    auditLog: {
      create: (...args: unknown[]) => auditCreateMock(...args),
      findMany: (...args: unknown[]) => auditFindManyMock(...args),
    },
  }),
}));

import { GET as tokensGet, POST as tokensPost } from "@/app/api/soc/agents/tokens/route";
import {
  countBusinessDaysElapsed,
  formatTokenDescription,
  isExpiredBeyondBusinessDays,
  parseTokenMetadata,
  sortTokensNewestFirst,
} from "@/server/soc/enrollmentTokenUtils";

describe("enrollmentTokenUtils", () => {
  it("counts business days elapsed skipping weekends", () => {
    const fri = new Date("2026-12-25T10:00:00Z"); // Friday
    expect(countBusinessDaysElapsed(fri, fri)).toBe(0);
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-24T10:00:00Z"))).toBe(0);
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-26T10:00:00Z"))).toBe(0); // Sat
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-27T10:00:00Z"))).toBe(0); // Sun
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-28T10:00:00Z"))).toBe(1); // Mon
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-29T11:00:00Z"))).toBe(2); // Tue
    expect(countBusinessDaysElapsed(fri, new Date("2026-12-30T10:00:00Z"))).toBe(3); // Wed
  });

  it("checks expiration beyond business days threshold", () => {
    const wed = new Date("2026-12-30T10:00:00Z");
    expect(isExpiredBeyondBusinessDays(undefined, wed)).toBe(false);
    expect(isExpiredBeyondBusinessDays("not-a-date", wed)).toBe(false);
    expect(isExpiredBeyondBusinessDays("2026-12-31T10:00:00Z", wed)).toBe(false); // future
    expect(isExpiredBeyondBusinessDays("2026-12-28T10:00:00Z", wed)).toBe(false); // Mon -> Wed = 2
    expect(isExpiredBeyondBusinessDays("2026-12-25T10:00:00Z", wed)).toBe(true); // Fri -> Wed = 3
    expect(isExpiredBeyondBusinessDays("2026-12-25T10:00:00Z", new Date("2026-12-29T11:00:00Z"))).toBe(false); // Fri -> Tue = 2
  });

  it("round-trips formatTokenDescription and parseTokenMetadata", () => {
    expect(formatTokenDescription(undefined, undefined)).toBeUndefined();
    expect(formatTokenDescription("   ", "   ")).toBeUndefined();

    const both = formatTokenDescription("web-prod-01", "frontend roll");
    expect(both).toBe("agent:web-prod-01 | frontend roll");
    expect(parseTokenMetadata(both)).toEqual({ agentName: "web-prod-01", note: "frontend roll" });

    const agentOnly = formatTokenDescription("db-01");
    expect(agentOnly).toBe("agent:db-01");
    expect(parseTokenMetadata(agentOnly)).toEqual({ agentName: "db-01", note: null });

    const noteOnly = formatTokenDescription(undefined, "general batch");
    expect(noteOnly).toBe("general batch");
    expect(parseTokenMetadata(noteOnly)).toEqual({ agentName: null, note: "general batch" });

    expect(parseTokenMetadata(undefined)).toEqual({ agentName: null, note: null });
    expect(parseTokenMetadata("agent:node-1 |   ")).toEqual({ agentName: "node-1", note: null });

    const longDesc = formatTokenDescription("host-a", "x".repeat(250));
    expect(longDesc?.length).toBe(200);
  });

  it("sorts tokens newest first by created_at with expires fallback and stable ties", () => {
    const sorted = sortTokensNewestFirst([
      { id: "old", created_at: "2026-12-01T00:00:00Z", expires: "2026-12-10T00:00:00Z" },
      { id: "tie-1", expires: "2026-12-05T00:00:00Z" },
      { id: "tie-2", expires: "2026-12-05T00:00:00Z" },
      { id: "newest", created_at: "2026-12-08T00:00:00Z", expires: "2026-12-09T00:00:00Z" },
      { id: "missing" },
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["newest", "tie-1", "tie-2", "old", "missing"]);
  });
});

describe("Enrollment Tokens API", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Wednesday 2026-12-30 12:00 UTC
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
    vi.clearAllMocks();
    requireAuthMock.mockResolvedValue({ id: "u1", role: "ADMIN" });
    requireRoleMock.mockResolvedValue({ id: "u1", role: "ADMIN" });
    auditCreateMock.mockResolvedValue({});
    auditFindManyMock.mockResolvedValue([]);
    deleteEnrollmentTokenMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GET sorts newest first, hides and auto-prunes stale expired tokens for ADMIN, and attaches agentName", async () => {
    listEnrollmentTokensMock.mockResolvedValue([
      {
        id: "tok-stale",
        address: "10.0.0.1",
        created_at: "2026-12-20T00:00:00Z",
        expires: "2026-12-25T10:00:00Z", // Fri -> Wed = 3 business days
        uses: 0,
        max_uses: 1,
      },
      {
        id: "tok-recent-exp",
        address: "10.0.0.1",
        created_at: "2026-12-26T00:00:00Z",
        expires: "2026-12-28T10:00:00Z", // Mon -> Wed = 2 business days (< 3)
        uses: 0,
        max_uses: 1,
        description: "legacy note",
      },
      {
        id: "tok-used",
        address: "10.0.0.1",
        created_at: "2026-12-29T00:00:00Z",
        expires: "2026-12-31T10:00:00Z",
        uses: 1,
        max_uses: 1,
        description: "agent:web-01 | prod",
      },
      {
        id: "tok-active",
        address: "10.0.0.1",
        created_at: "2026-12-30T10:00:00Z",
        expires: "2026-12-31T22:00:00Z",
        uses: 0,
        max_uses: 2,
      },
    ]);

    auditFindManyMock.mockResolvedValue([
      { entityId: "tok-recent-exp", afterJson: { agentName: "audit-host-01" } },
      { entityId: "tok-used", afterJson: { agentName: "ignored-fallback" } },
    ]);

    const res = await tokensGet(new Request("http://localhost/api/soc/agents/tokens"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        available: boolean;
        prunedCount: number;
        tokens: Array<{ id: string; agentName: string | null; note: string | null; status: string }>;
      };
    };

    expect(body.data.available).toBe(true);
    expect(body.data.prunedCount).toBe(1);
    expect(deleteEnrollmentTokenMock).toHaveBeenCalledTimes(1);
    expect(deleteEnrollmentTokenMock).toHaveBeenCalledWith("tok-stale");
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "soc.agent.token_auto_prune",
          entityType: "WazuhEnrollmentToken",
          entityId: "expired",
          afterJson: { prunedCount: 1, tokenIds: ["tok-stale"] },
        }),
      }),
    );

    expect(body.data.tokens.map((t) => t.id)).toEqual(["tok-active", "tok-used", "tok-recent-exp"]);
    expect(body.data.tokens[0]).toMatchObject({ id: "tok-active", agentName: null, note: null, status: "active" });
    expect(body.data.tokens[1]).toMatchObject({ id: "tok-used", agentName: "web-01", note: "prod", status: "used" });
    expect(body.data.tokens[2]).toMatchObject({
      id: "tok-recent-exp",
      agentName: "audit-host-01",
      note: "legacy note",
      status: "expired",
    });
  });

  it("GET hides stale expired tokens without deleting for non-ADMIN users", async () => {
    requireAuthMock.mockResolvedValue({ id: "u2", role: "ANALYST" });
    listEnrollmentTokensMock.mockResolvedValue([
      {
        id: "tok-stale",
        address: "10.0.0.1",
        expires: "2026-12-25T10:00:00Z",
      },
      {
        id: "tok-active",
        address: "10.0.0.1",
        expires: "2026-12-31T10:00:00Z",
      },
    ]);

    const res = await tokensGet(new Request("http://localhost/api/soc/agents/tokens"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { prunedCount: number; tokens: Array<{ id: string }> } };
    expect(body.data.prunedCount).toBe(0);
    expect(body.data.tokens.map((t) => t.id)).toEqual(["tok-active"]);
    expect(deleteEnrollmentTokenMock).not.toHaveBeenCalled();
  });

  it("POST encodes agentName into Wazuh description and writes agentName to AuditLog", async () => {
    createEnrollmentTokenMock.mockResolvedValue({
      id: "tok-new",
      token: "eyJ2ZXIiOjF9.xyz",
      address: "192.168.250.20",
    });

    const req = new Request("http://localhost/api/soc/agents/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: "192.168.250.20",
        ttl: "12h",
        maxUses: 1,
        agentName: "web-prod-01",
        description: "blue-green deploy",
        embedCa: true,
      }),
    });

    const res = await tokensPost(req);
    expect(res.status).toBe(201);
    expect(createEnrollmentTokenMock).toHaveBeenCalledWith({
      address: "192.168.250.20",
      ttl: "12h",
      max_uses: 1,
      description: "agent:web-prod-01 | blue-green deploy",
      embed_ca: true,
    });
    expect(auditCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "soc.agent.token_create",
          entityType: "WazuhEnrollmentToken",
          entityId: "tok-new",
          afterJson: expect.objectContaining({
            address: "192.168.250.20",
            ttl: "12h",
            maxUses: 1,
            embedCa: true,
            agentName: "web-prod-01",
          }),
        }),
      }),
    );

    const body = (await res.json()) as {
      data: { token: { id: string; agentName: string | null; note: string | null; status: string } };
    };
    expect(body.data.token).toMatchObject({
      id: "tok-new",
      agentName: "web-prod-01",
      note: "blue-green deploy",
      status: "active",
    });

    const badReq = new Request("http://localhost/api/soc/agents/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address: "192.168.250.20",
        ttl: "12h",
        agentName: "bad name;rm -rf /",
      }),
    });
    expect((await tokensPost(badReq)).status).toBe(400);
  });
});
