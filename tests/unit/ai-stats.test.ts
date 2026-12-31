import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "ADMIN" as "ADMIN" | "SOC_ANALYST" | "IT_ENGINEER" | "VIEWER",
  rows: [] as { entityType: string; timestamp: Date; afterJson: unknown }[],
  findManyCalls: [] as unknown[],
}));

vi.mock("@/server/auth", async () => {
  const { AppError } = await import("@/server/errors");
  return {
    requireRole: async (roles: string[]) => {
      if (state.role !== "ADMIN" && !roles.includes(state.role)) {
        throw new AppError("FORBIDDEN", "Forbidden", 403);
      }
      return { id: "u-1", username: "tester", role: state.role };
    },
  };
});

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    auditLog: {
      findMany: async (args: unknown) => {
        state.findManyCalls.push(args);
        return state.rows;
      },
    },
  }),
}));

import { GET } from "@/app/api/soc/ai/stats/route";
import { aggregateAiStats, type AiAuditRow } from "@/server/ai/aiStats";

const row = (entityType: string, afterJson: unknown): AiAuditRow => ({
  entityType,
  timestamp: new Date("2026-12-30T00:00:00Z"),
  afterJson,
});

beforeEach(() => {
  state.role = "ADMIN";
  state.rows = [];
  state.findManyCalls = [];
});

describe("aggregateAiStats", () => {
  it("returns nulls and zeros for 0 samples", () => {
    expect(aggregateAiStats([])).toEqual({
      analysis: {
        count: 0,
        failed: 0,
        failureRate: null,
        p50Ms: null,
        p95Ms: null,
        maxMs: null,
      },
      remediation: {
        count: 0,
        failed: 0,
        failureRate: null,
        p50Ms: null,
        p95Ms: null,
        maxMs: null,
      },
    });
  });

  it("handles a single successful sample and a single failed sample", () => {
    const result = aggregateAiStats([
      row("AiAnalysis", { ok: true, durationMs: 420 }),
      row("AiRemediation", { ok: false, durationMs: 900 }),
    ]);

    expect(result.analysis).toEqual({
      count: 1,
      failed: 0,
      failureRate: 0,
      p50Ms: 420,
      p95Ms: 420,
      maxMs: 420,
    });
    expect(result.remediation).toEqual({
      count: 1,
      failed: 1,
      failureRate: 1,
      p50Ms: null,
      p95Ms: null,
      maxMs: null,
    });
  });

  it("computes nearest-rank p50, p95, and max only from successful samples", () => {
    const rows: AiAuditRow[] = [];
    for (let i = 1; i <= 20; i += 1) {
      rows.push(row("AiAnalysis", { ok: true, durationMs: i * 100 }));
    }
    // Slow failures must not pollute p50/p95/max, only count and failureRate.
    rows.push(row("AiAnalysis", { ok: false, durationMs: 45_000 }));
    rows.push(row("AiAnalysis", { ok: false, durationMs: 45_000 }));
    rows.push(row("AiAnalysis", { ok: false, durationMs: 45_000 }));
    rows.push(row("AiAnalysis", { ok: false, durationMs: 45_000 }));
    rows.push(row("AiAnalysis", { ok: false, durationMs: 45_000 }));

    const result = aggregateAiStats(rows);
    expect(result.analysis).toEqual({
      count: 25,
      failed: 5,
      failureRate: 0.2,
      p50Ms: 1000,
      p95Ms: 1900,
      maxMs: 2000,
    });
  });

  it("excludes legacy/malformed rows missing boolean ok or valid durationMs from count and failureRate", () => {
    const result = aggregateAiStats([
      // Valid samples: 1 ok, 1 failed => count 2, failed 1, failureRate 0.5
      row("AiAnalysis", { ok: true, durationMs: 300 }),
      row("AiAnalysis", { ok: false, durationMs: 800 }),
      // Excluded legacy/malformed rows:
      row("AiAnalysis", { provider: "OPENAI_COMPAT", model: "soc-triage" }),
      row("AiAnalysis", { provider: "OPENAI_COMPAT", durationMs: 500 }),
      row("AiAnalysis", { ok: "true", durationMs: 500 }),
      row("AiAnalysis", { ok: 1, durationMs: 500 }),
      row("AiAnalysis", { ok: true }),
      row("AiAnalysis", { ok: true, durationMs: "500" }),
      row("AiAnalysis", { ok: true, durationMs: -1 }),
      row("AiAnalysis", { ok: false, durationMs: Number.NaN }),
      row("AiAnalysis", { ok: true, durationMs: Number.POSITIVE_INFINITY }),
      row("AiAnalysis", null),
      row("AiAnalysis", "invalid"),
    ]);

    expect(result.analysis).toEqual({
      count: 2,
      failed: 1,
      failureRate: 0.5,
      p50Ms: 300,
      p95Ms: 300,
      maxMs: 300,
    });
  });
});

describe("GET /api/soc/ai/stats", () => {
  it("queries the latest 1001 rows with select and reports truncated only when >1000", async () => {
    state.rows = Array.from({ length: 1000 }, () =>
      row("AiAnalysis", { ok: true, durationMs: 250 }),
    );
    const okRes = await GET(new Request("http://soc/api/soc/ai/stats?days=7"));
    const okBody = (await okRes.json()) as {
      data: { analysis: { count: number } };
      meta: { days: number; truncated: boolean };
    };
    expect(okRes.status).toBe(200);
    expect(okBody.data.analysis.count).toBe(1000);
    expect(okBody.meta).toMatchObject({ days: 7, truncated: false });
    expect(state.findManyCalls[0]).toMatchObject({
      orderBy: { timestamp: "desc" },
      take: 1001,
      select: { entityType: true, timestamp: true, afterJson: true },
    });

    state.rows = Array.from({ length: 1001 }, (_, idx) =>
      row("AiAnalysis", { ok: true, durationMs: idx === 1000 ? 999999 : 250 }),
    );
    const truncRes = await GET(new Request("http://soc/api/soc/ai/stats"));
    const truncBody = (await truncRes.json()) as {
      data: { analysis: { count: number; maxMs: number } };
      meta: { days: number; truncated: boolean };
    };
    expect(truncRes.status).toBe(200);
    expect(truncBody.meta).toMatchObject({ days: 7, truncated: true });
    expect(truncBody.data.analysis.count).toBe(1000);
    expect(truncBody.data.analysis.maxMs).toBe(250);
  });

  it.each(["0", "-1", "abc", "7.5", "91", ""])(
    "returns 400 for invalid days=%j without querying DB",
    async (raw) => {
      const res = await GET(
        new Request(`http://soc/api/soc/ai/stats?days=${encodeURIComponent(raw)}`),
      );
      expect(res.status).toBe(400);
      expect(state.findManyCalls).toHaveLength(0);
    },
  );

  it("allows SOC_ANALYST and rejects VIEWER and IT_ENGINEER with 403", async () => {
    state.role = "SOC_ANALYST";
    expect(
      (await GET(new Request("http://soc/api/soc/ai/stats?days=7"))).status,
    ).toBe(200);

    state.findManyCalls = [];
    state.role = "VIEWER";
    expect(
      (await GET(new Request("http://soc/api/soc/ai/stats?days=7"))).status,
    ).toBe(403);
    expect(state.findManyCalls).toHaveLength(0);

    state.role = "IT_ENGINEER";
    expect(
      (await GET(new Request("http://soc/api/soc/ai/stats?days=7"))).status,
    ).toBe(403);
    expect(state.findManyCalls).toHaveLength(0);
  });
});
