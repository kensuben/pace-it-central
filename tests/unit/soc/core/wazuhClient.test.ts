import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetWazuhClient, wazuhFetch } from "@/server/soc/wazuhClient";

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({ integrationConfig: { findUnique: async () => null } }),
}));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const authCalls = () => fetchMock.mock.calls.filter(([url]) => url.includes("authenticate")).length;

/** Answers auth requests with a token and everything else from the queue. */
function serve(...queue: Response[]) {
  fetchMock.mockImplementation(async (url) =>
    url.includes("authenticate") ? json({ data: { token: "t" } }) : (queue.shift() ?? json({ data: {} })),
  );
}

beforeEach(() => {
  vi.stubEnv("WAZUH_API_URL", "https://wazuh.example.test:55000");
  vi.stubEnv("WAZUH_API_USER", "svc");
  vi.stubEnv("WAZUH_API_PASSWORD", "secret-value");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  resetWazuhClient();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("wazuhClient", () => {
  it("deduplicates concurrent token requests", async () => {
    serve();
    await Promise.all([wazuhFetch("/a"), wazuhFetch("/b"), wazuhFetch("/c")]);
    expect(authCalls()).toBe(1);
  });

  it("refreshes the token and retries once on 401", async () => {
    serve(json({}, 401), json({}, 401), json({}, 401));
    await expect(wazuhFetch("/a")).rejects.toMatchObject({ code: "HTTP_ERROR" });
    expect(authCalls()).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("retries 429 at most once", async () => {
    vi.useFakeTimers();
    serve(json({}, 429, { "retry-after": "999" }), json({}, 429), json({}, 429));
    const result = expect(wazuhFetch("/a")).rejects.toThrow("429");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("caches GET responses only", async () => {
    serve();
    await wazuhFetch("/a");
    await wazuhFetch("/a");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await wazuhFetch("/a", { method: "PUT" });
    await wazuhFetch("/a", { method: "PUT" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("reports NOT_CONFIGURED without defaults and never leaks the password", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(wazuhFetch("/a")).rejects.toThrow(/^Wazuh Manager is unreachable\.$/);
    vi.stubEnv("WAZUH_API_PASSWORD", "");
    await expect(wazuhFetch("/a")).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
  });
});
