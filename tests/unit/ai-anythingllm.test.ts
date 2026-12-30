import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

import { generateJsonWithLlm } from "@/server/ai/llmProvider";

afterEach(() => vi.unstubAllGlobals());

it("speaks AnythingLLM's OpenAI-compatible endpoint: workspace slug as model, user message last", async () => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    Response.json({ object: "chat.completion", choices: [{ message: { role: "assistant", content: '```json\n{"ok":true}\n```' } }] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const config = { provider: "OPENAI_COMPAT" as const, baseUrl: "http://10.0.0.8:3001/api/v1/openai", model: "soc-triage", apiKey: "k" };
  await expect(generateJsonWithLlm("p", z.object({ ok: z.boolean() }), { config })).resolves.toMatchObject({ data: { ok: true } });
  const [url, init] = fetchMock.mock.calls[0]!;
  const body = JSON.parse(String(init.body)) as { model: string; messages: { role: string }[] };
  expect(url).toBe("http://10.0.0.8:3001/api/v1/openai/chat/completions");
  expect(body.model).toBe("soc-triage");
  expect(body.messages.at(-1)!.role).toBe("user");
});

it("treats an AnythingLLM error (null content) as invalid output, so triage falls back to rules", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ choices: [{ message: { content: null } }] }));
  const config = { provider: "OPENAI_COMPAT" as const, baseUrl: "http://10.0.0.8:3001/api/v1/openai", model: "soc-triage" };
  await expect(generateJsonWithLlm("p", z.object({}), { config })).rejects.toMatchObject({ code: "LLM_INVALID_OUTPUT" });
});

it("strips accidental /chat/completions suffix pasted into AnythingLLM Base URL", async () => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    Response.json({ choices: [{ message: { content: '{"ok":true}' } }] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const config = {
    provider: "OPENAI_COMPAT" as const,
    baseUrl: "http://10.0.0.8:3001/api/v1/openai/chat/completions",
    model: "soc-triage",
  };
  await expect(generateJsonWithLlm("p", z.object({ ok: z.boolean() }), { config })).resolves.toMatchObject({
    data: { ok: true },
  });
  expect(fetchMock.mock.calls[0]![0]).toBe("http://10.0.0.8:3001/api/v1/openai/chat/completions");
});
