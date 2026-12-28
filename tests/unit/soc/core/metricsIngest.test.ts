import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.fn();
const deleteManyMock = vi.fn();
const findManyMock = vi.fn();

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    socAgentMetric: {
      create: (...args: unknown[]) => createMock(...args),
      deleteMany: (...args: unknown[]) => deleteManyMock(...args),
      findMany: (...args: unknown[]) => findManyMock(...args),
    },
  }),
}));

import { POST } from "@/app/api/soc/metrics/ingest/route";
import {
  getMetricsIngestToken,
  recordAgentMetricSample,
  verifyMetricsIngestBearer,
} from "@/server/soc/metricsIngestService";

const TEST_SECRET = "test-jwt-secret-that-is-definitely-at-least-32-chars-long";

describe("metricsIngestService & POST /api/soc/metrics/ingest", () => {
  const originalJwt = process.env.JWT_SECRET;
  const originalToken = process.env.SOC_METRICS_INGEST_TOKEN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = TEST_SECRET;
    delete process.env.SOC_METRICS_INGEST_TOKEN;
    deleteManyMock.mockResolvedValue({ count: 0 });
  });

  afterEach(() => {
    if (originalJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwt;
    if (originalToken === undefined) delete process.env.SOC_METRICS_INGEST_TOKEN;
    else process.env.SOC_METRICS_INGEST_TOKEN = originalToken;
  });

  it("derives a deterministic HMAC token and verifies bearer headers securely", () => {
    const token = getMetricsIngestToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(getMetricsIngestToken()).toBe(token);
    expect(verifyMetricsIngestBearer(`Bearer ${token}`)).toBe(true);
    expect(verifyMetricsIngestBearer(`Bearer ${token.slice(0, -1)}x`)).toBe(false);
    expect(verifyMetricsIngestBearer("Bearer short")).toBe(false);
    expect(verifyMetricsIngestBearer(null)).toBe(false);

    process.env.SOC_METRICS_INGEST_TOKEN = "custom-ingest-token-value-12345";
    expect(getMetricsIngestToken()).toBe("custom-ingest-token-value-12345");
    expect(verifyMetricsIngestBearer("Bearer custom-ingest-token-value-12345")).toBe(true);
    expect(verifyMetricsIngestBearer(`Bearer ${token}`)).toBe(false);
  });

  it("rejects unauthorized or invalid payloads and accepts valid metric samples", async () => {
    const token = getMetricsIngestToken();

    const unauth = await POST(
      new Request("http://localhost/api/soc/metrics/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: "002", cpu: 3.1, memory: 12.2, storage: 26 }),
      }),
    );
    expect(unauth.status).toBe(401);

    const invalid = await POST(
      new Request("http://localhost/api/soc/metrics/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ agentId: "002" }),
      }),
    );
    expect(invalid.status).toBe(400);

    const sampledAt = new Date("2026-12-28T08:40:00Z");
    createMock.mockResolvedValueOnce({ id: "m1", agentId: "002", sampledAt });

    const ok = await POST(
      new Request("http://localhost/api/soc/metrics/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          agentId: "002",
          agentName: "ubwsrv-01-2224",
          hostname: "ubtsrvweb01",
          cpu: 3.14,
          memory: 11.86,
          storage: 26,
          timestamp: sampledAt.toISOString(),
        }),
      }),
    );
    expect(ok.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith({
      data: {
        agentId: "002",
        agentName: "ubwsrv-01-2224",
        hostname: "ubtsrvweb01",
        cpu: 3.1,
        memory: 11.9,
        storage: 26,
        sampledAt,
      },
    });
  });

  it("persists samples via recordAgentMetricSample", async () => {
    const sampledAt = new Date("2026-12-28T08:41:00Z");
    createMock.mockResolvedValueOnce({ id: "m2", agentId: "002", sampledAt });
    const row = await recordAgentMetricSample({
      agentId: "002",
      cpu: 5.5,
      memory: 20,
      storage: 30,
      sampledAt,
    });
    expect(row.id).toBe("m2");
  });
});
