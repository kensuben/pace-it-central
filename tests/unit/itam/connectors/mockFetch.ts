import { vi } from "vitest";

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Replaces `fetch` with a router; a handler returns a JSON value or a ready Response. */
export function mockFetch(handler: (call: Call) => unknown) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = {
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const result = handler(call);
    return result instanceof Response ? result : new Response(JSON.stringify(result));
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export const reply = (status: number, body: unknown = null) => new Response(JSON.stringify(body), { status });
