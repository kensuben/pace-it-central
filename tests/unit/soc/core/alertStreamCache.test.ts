import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const indexerSearchMock = vi.fn();

vi.mock("@/server/soc/indexerClient", () => ({
  ALERT_INDEX: "wazuh-findings-v5-*,wazuh-alerts-*",
  FINDINGS_INDEX: "wazuh-findings-v5-*,wazuh-alerts-*",
  EVENTS_INDEX: "wazuh-events-v5-*,wazuh-findings-v5-*,wazuh-alerts-*",
  indexerSearch: (...args: unknown[]) => indexerSearchMock(...args),
  totalHits: (res: { hits?: { total?: { value?: number } | number } }) =>
    typeof res.hits?.total === "number" ? res.hits.total : (res.hits?.total?.value ?? 0),
}));

import { getCachedRecentAlerts, resetRecentAlertsCache } from "@/server/soc/alertStreamService";

function mockResponse(id: string) {
  return {
    hits: {
      total: { value: 1 },
      hits: [
        {
          _id: id,
          _source: {
            "@timestamp": "2026-12-28T00:00:00Z",
            rule: { id: "5716", level: 7, description: "test" },
            agent: { id: "001", name: "web01" },
          },
        },
      ],
    },
  };
}

describe("getCachedRecentAlerts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    indexerSearchMock.mockReset();
    resetRecentAlertsCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("deduplicates concurrent in-flight requests and caches within TTL", async () => {
    let resolveSearch!: (value: unknown) => void;
    indexerSearchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
    );

    const p1 = getCachedRecentAlerts(4500, 50);
    const p2 = getCachedRecentAlerts(4500, 50);
    expect(indexerSearchMock).toHaveBeenCalledTimes(1);

    resolveSearch(mockResponse("a1"));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.alerts[0]?.id).toBe("a1");
    expect(r2.alerts[0]?.id).toBe("a1");

    const r3 = await getCachedRecentAlerts(4500, 50);
    expect(r3.alerts[0]?.id).toBe("a1");
    expect(indexerSearchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5000);
    indexerSearchMock.mockResolvedValueOnce(mockResponse("a2"));
    const r4 = await getCachedRecentAlerts(4500, 50);
    expect(r4.alerts[0]?.id).toBe("a2");
    expect(indexerSearchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache rejected fetches", async () => {
    indexerSearchMock.mockRejectedValueOnce(new Error("indexer down"));
    await expect(getCachedRecentAlerts(4500, 50)).rejects.toThrow("indexer down");

    indexerSearchMock.mockResolvedValueOnce(mockResponse("recovered"));
    const recovered = await getCachedRecentAlerts(4500, 50);
    expect(recovered.alerts[0]?.id).toBe("recovered");
    expect(indexerSearchMock).toHaveBeenCalledTimes(2);
  });
});
