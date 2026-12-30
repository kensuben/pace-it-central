import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeAlert } from "@/server/soc/alertStreamService";
import { indexerSearch } from "@/server/soc/indexerClient";

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({ integrationConfig: { findUnique: async () => null } }),
}));

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.stubEnv("WAZUH_INDEXER_URL", "https://indexer.example.test:9200");
  vi.stubEnv("WAZUH_INDEXER_USER", "reader");
  vi.stubEnv("WAZUH_INDEXER_PASSWORD", "pw");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("indexerClient", () => {
  it("sends basic auth, index flags, a timeout and no redirects", async () => {
    fetchMock.mockResolvedValue(new Response("{}"));
    await indexerSearch("wazuh-alerts-*", { size: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("ignore_unavailable=true&allow_no_indices=true");
    expect(init?.headers).toMatchObject({ Authorization: `Basic ${Buffer.from("reader:pw").toString("base64")}` });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.redirect).toBe("manual");
  });

  it("maps a timeout to a NETWORK error", async () => {
    fetchMock.mockRejectedValue(new DOMException("aborted", "TimeoutError"));
    await expect(indexerSearch("x", {})).rejects.toMatchObject({
      code: "NETWORK",
      message: "Wazuh Indexer request timed out.",
    });
  });

  it("retries without aggregations on HTTP 500", async () => {
    fetchMock.mockResolvedValueOnce(new Response("reduce failed", { status: 500 }));
    fetchMock.mockResolvedValueOnce(new Response("{}"));
    await indexerSearch("x", { size: 1, aggs: {} }, { fallbackBodyWithoutAggs: { size: 1 } });
    expect(fetchMock.mock.calls[1][1]?.body).toBe('{"size":1}');
  });

  it("reports NOT_CONFIGURED without calling out", async () => {
    vi.stubEnv("WAZUH_INDEXER_PASSWORD", "");
    await expect(indexerSearch("x", {})).rejects.toMatchObject({ code: "NOT_CONFIGURED", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("wraps malformed JSON or body timeouts into IndexerError and retries aggs on HTTP 400", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{not-json", { status: 200 }));
    await expect(indexerSearch("x", {})).rejects.toMatchObject({ code: "NETWORK", status: 502 });

    fetchMock.mockResolvedValueOnce(new Response("bad agg", { status: 400 }));
    fetchMock.mockResolvedValueOnce(new Response("{}"));
    await indexerSearch("x", { size: 1, aggs: {} }, { fallbackBodyWithoutAggs: { size: 1 } });
    expect(fetchMock.mock.calls[2][1]?.body).toBe('{"size":1}');
  });

  it("normalizes alerts safely when source fields are missing or non-array", () => {
    const alert = normalizeAlert({
      _id: "h1",
      _source: {
        rule: { groups: "sshd" as unknown as string[], mitre: { id: "T1110" as unknown as string[] } },
        wazuh: { rule: { level: "high", groups: { bad: true } as unknown as string[] } },
      },
    });
    expect(alert.severity).toBe("high");
    expect(alert.rule.groups).toEqual(["sshd"]);
    expect(alert.rule.mitre.ids).toEqual(["T1110"]);
  });
});
