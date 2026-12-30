import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  lookupGeoIps,
  mergePublicSourceIpBuckets,
  resetGeoipCache,
  resetGeoipRouteCache,
  resolveTopAttackOrigins,
} from "@/server/soc/geoipService";
import { fetchNodeMetrics, parsePrometheus, summarizeNodeMetrics } from "@/server/soc/metricsService";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const geo = () => new Response(JSON.stringify({ success: true, country: "VN", latitude: 10, longitude: 106 }));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  resetGeoipCache();
  resetGeoipRouteCache();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Prometheus parser", () => {
  it("takes the last token, skips NaN and comments, and clamps used memory", () => {
    const samples = parsePrometheus(
      [
        "# HELP x y",
        'node_filesystem_size_bytes{mountpoint="/",device="a b 7"} 100',
        'node_filesystem_avail_bytes{mountpoint="/",device="a b 7"} 25',
        "node_load1 NaN",
        "node_memory_MemTotal_bytes 1e3",
        "node_memory_MemAvailable_bytes 2000",
      ].join("\n"),
    );
    expect(samples).toHaveLength(4);
    const summary = summarizeNodeMetrics(samples);
    expect(summary.disk).toMatchObject({ usedBytes: 75, percent: 75 });
    expect(summary.memory?.usedBytes).toBe(0);
    expect(summary.cpu.load1).toBeNull();
  });

  it("refuses public agent addresses", async () => {
    await expect(fetchNodeMetrics("8.8.8.8")).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GeoIP", () => {
  it("never looks up private addresses", async () => {
    expect(await lookupGeoIps(["10.1.2.3", "127.0.0.1", "::1", "not-an-ip"])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caches hits for 24h and errors for 5m", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (url) => (url.endsWith("8.8.8.8") ? geo() : new Response("", { status: 500 })));
    await lookupGeoIps(["8.8.8.8", "1.1.1.1"]);
    await lookupGeoIps(["8.8.8.8", "1.1.1.1"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(6 * 60_000);
    await lookupGeoIps(["8.8.8.8", "1.1.1.1"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("limits uncached lookups to 30 per call", async () => {
    fetchMock.mockImplementation(async () => geo());
    await lookupGeoIps(Array.from({ length: 40 }, (_, i) => `8.8.4.${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(30);
  });

  it("merges Wazuh 5.0 source.ip with legacy data.srcip without double-counting and tracks unresolved public IPs", async () => {
    const counts = mergePublicSourceIpBuckets({
      wcsBuckets: [
        { key: "77.91.65.31", doc_count: 14 },
        { key: "77.91.65.33", doc_count: 9 },
        { key: "192.168.1.10", doc_count: 99 },
      ],
      legacyBuckets: [
        { key: "77.91.65.31", doc_count: 10 },
        { key: "10.0.0.5", doc_count: 50 },
      ],
      altBuckets: [{ key: "77.91.65.36", doc_count: 5 }],
    });
    expect([...counts.entries()]).toEqual([
      ["77.91.65.31", 14],
      ["77.91.65.33", 9],
      ["77.91.65.36", 5],
    ]);

    fetchMock.mockImplementation(async (url) =>
      url.endsWith("77.91.65.31")
        ? new Response(JSON.stringify({ success: true, country: "Netherlands", country_code: "NL", latitude: 52.37, longitude: 4.89 }))
        : new Response("", { status: 500 }),
    );
    const result = await resolveTopAttackOrigins(counts);
    expect(result.locations).toMatchObject([
      { ip: "77.91.65.31", country: "Netherlands", count: 14 },
    ]);
    expect(result.unresolvedSources).toEqual([
      { ip: "77.91.65.33", count: 9 },
      { ip: "77.91.65.36", count: 5 },
    ]);
  });
});
