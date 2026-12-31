import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const state = vi.hoisted(() => ({
  configJson: {} as Record<string, unknown>,
  audits: [] as { data: Record<string, unknown> }[],
  auditThrow: false,
  kevDelayMs: 0,
}));

let fakeNow = 1000;

vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    integrationConfig: {
      findUnique: async () => ({
        configJson: state.configJson,
        isEnabled: true,
        secretsEnc: null,
      }),
    },
    auditLog: {
      create: async (row: { data: Record<string, unknown> }) => {
        if (state.auditThrow) throw new Error("audit db down");
        state.audits.push(row);
      },
    },
  }),
}));

vi.mock("@/server/auth", () => ({
  requireRole: async () => ({
    id: `u-${Math.random()}`,
    username: "tester",
  }),
}));

vi.mock("@/server/soc/ctiEnrichmentService", () => ({
  lookupCisaKev: async () => {
    fakeNow += state.kevDelayMs;
    return true;
  },
}));

import { POST as analyzePost } from "@/app/api/soc/ai/analyze/route";
import { POST as remediationPost } from "@/app/api/soc/ai/remediation/route";
import { generateJsonWithLlm, LlmError } from "@/server/ai/llmProvider";

const baseConfig = {
  enabled: true,
  provider: "OPENAI_COMPAT",
  baseUrl: "https://10.0.0.5/api/v1/openai",
  model: "soc-triage",
  knowledgeModel: "soc-knowledge",
};

const validAnalysis = {
  summary: "FAKE_AI_SUMMARY_SECRET",
  riskLevel: "LOW",
  riskScore: 10,
  threats: [],
  insights: ["FAKE_AI_INSIGHT"],
  recommendations: ["FAKE_AI_REC"],
};

const postJson = (handler: (req: Request) => Promise<Response>, body: unknown) =>
  handler(
    new Request("http://soc/api", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

const fakeLogBody = {
  type: "logs",
  logs: [{ message: "FAKE_LOG_PAYLOAD_DO_NOT_AUDIT" }],
};

const fakeVulnBody = {
  type: "vulnerability",
  packageFamily: "openssl",
  packageVersion: "3.0.2",
  severity: "High",
  cves: ["CVE-2099-0001"],
};

beforeEach(() => {
  fakeNow = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => fakeNow);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  state.configJson = { ...baseConfig };
  state.audits = [];
  state.auditThrow = false;
  state.kevDelayMs = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("generateJsonWithLlm timing", () => {
  const schema = z.object({ ok: z.boolean() });

  it("returns integer durationMs using performance.now()", async () => {
    vi.stubGlobal("fetch", async () => {
      fakeNow += 245.6;
      return Response.json({
        choices: [{ message: { content: '{"ok":true}' } }],
      });
    });

    const result = await generateJsonWithLlm("p", schema, {
      config: {
        provider: "OPENAI_COMPAT",
        baseUrl: "https://10.0.0.5/api/v1/openai",
        model: "soc-triage",
      },
    });
    expect(result.durationMs).toBe(246);
    expect(Number.isInteger(result.durationMs)).toBe(true);
  });

  it("leaves LLM_NOT_CONFIGURED without durationMs", async () => {
    await expect(
      generateJsonWithLlm("p", schema, { config: null }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof LlmError &&
        error.code === "LLM_NOT_CONFIGURED" &&
        error.durationMs === undefined
      );
    });
  });

  it("attaches durationMs, provider, and model to HTTP, timeout, JSON, and schema LlmErrors", async () => {
    const config = {
      provider: "OPENAI_COMPAT" as const,
      baseUrl: "https://10.0.0.5/api/v1/openai",
      model: "soc-triage",
    };

    vi.stubGlobal("fetch", async () => {
      fakeNow += 120;
      const err = new Error("aborted");
      err.name = "TimeoutError";
      throw err;
    });
    await expect(generateJsonWithLlm("p", schema, { config })).rejects.toMatchObject({
      name: "LlmError",
      code: "LLM_REQUEST_FAILED",
      durationMs: 120,
      provider: "OPENAI_COMPAT",
      model: "soc-triage",
    });

    vi.stubGlobal("fetch", async () => {
      fakeNow += 80;
      return new Response("upstream error", { status: 500 });
    });
    await expect(generateJsonWithLlm("p", schema, { config })).rejects.toMatchObject({
      name: "LlmError",
      code: "LLM_REQUEST_FAILED",
      durationMs: 80,
      provider: "OPENAI_COMPAT",
      model: "soc-triage",
    });

    vi.stubGlobal("fetch", async () => {
      fakeNow += 95;
      return Response.json({
        choices: [{ message: { content: "not json" } }],
      });
    });
    await expect(generateJsonWithLlm("p", schema, { config })).rejects.toMatchObject({
      name: "LlmError",
      code: "LLM_INVALID_OUTPUT",
      durationMs: 95,
      provider: "OPENAI_COMPAT",
      model: "soc-triage",
    });

    vi.stubGlobal("fetch", async () => {
      fakeNow += 110;
      return Response.json({
        choices: [{ message: { content: '{"ok":"wrong"}' } }],
      });
    });
    await expect(generateJsonWithLlm("p", schema, { config })).rejects.toMatchObject({
      name: "LlmError",
      code: "LLM_INVALID_OUTPUT",
      durationMs: 110,
      provider: "OPENAI_COMPAT",
      model: "soc-triage",
    });
  });

  it("rethrows non-LlmError unchanged", async () => {
    const boom = new TypeError("unexpected runtime error");
    vi.stubGlobal("fetch", async () => {
      return Response.json({
        choices: [{ message: { content: '{"ok":true}' } }],
      });
    });
    const brokenSchema = z.object({ ok: z.boolean() }).transform(() => {
      throw boom;
    });

    await expect(
      generateJsonWithLlm("p", brokenSchema, {
        config: {
          provider: "OPENAI_COMPAT",
          baseUrl: "https://10.0.0.5/api/v1/openai",
          model: "soc-triage",
        },
      }),
    ).rejects.toBe(boom);
  });
});

describe("POST /api/soc/ai/analyze timing and audit", () => {
  it("records ok:true and returns meta.durationMs without sensitive content", async () => {
    vi.stubGlobal("fetch", async () => {
      fakeNow += 321;
      return Response.json({
        choices: [{ message: { content: JSON.stringify(validAnalysis) } }],
      });
    });

    const response = await postJson(analyzePost, fakeLogBody);
    const body = (await response.json()) as { meta: Record<string, unknown> };
    expect(response.status).toBe(200);
    expect(body.meta.durationMs).toBe(321);
    expect(state.audits).toHaveLength(1);
    const audit = state.audits[0]!.data;
    expect(audit).toMatchObject({
      action: "SOC_AI_ANALYSIS",
      entityType: "AiAnalysis",
      entityId: "logs",
      afterJson: {
        ok: true,
        provider: "OPENAI_COMPAT",
        model: "soc-triage",
        durationMs: 321,
      },
    });
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain("FAKE_LOG_PAYLOAD_DO_NOT_AUDIT");
    expect(serialized).not.toContain("FAKE_AI_SUMMARY_SECRET");
  });

  it.each([
    [
      "timeout",
      async () => {
        fakeNow += 400;
        const err = new Error("aborted");
        err.name = "TimeoutError";
        throw err;
      },
      "LLM_REQUEST_FAILED",
      400,
    ],
    [
      "HTTP 500",
      async () => {
        fakeNow += 150;
        return new Response("FAKE_UPSTREAM_BODY", { status: 500 });
      },
      "LLM_REQUEST_FAILED",
      150,
    ],
    [
      "malformed JSON",
      async () => {
        fakeNow += 210;
        return Response.json({
          choices: [{ message: { content: "FAKE_AI_GARBAGE" } }],
        });
      },
      "LLM_INVALID_OUTPUT",
      210,
    ],
    [
      "schema mismatch",
      async () => {
        fakeNow += 190;
        return Response.json({
          choices: [{ message: { content: '{"summary":"FAKE_AI_BAD"}' } }],
        });
      },
      "LLM_INVALID_OUTPUT",
      190,
    ],
  ])(
    "audits failure (%s) without message or payloads and returns original 502",
    async (_label, fetchImpl, expectedCode, expectedMs) => {
      vi.stubGlobal("fetch", fetchImpl);
      const response = await postJson(analyzePost, fakeLogBody);
      const body = (await response.json()) as {
        errors: { code: string }[];
      };
      expect(response.status).toBe(502);
      expect(body.errors[0]?.code).toBe(expectedCode);
      expect(state.audits).toHaveLength(1);
      const after = state.audits[0]!.data.afterJson as Record<string, unknown>;
      expect(after).toEqual({
        ok: false,
        code: expectedCode,
        durationMs: expectedMs,
        provider: "OPENAI_COMPAT",
        model: "soc-triage",
      });
      expect(after).not.toHaveProperty("message");
      const serialized = JSON.stringify(state.audits[0]!.data);
      expect(serialized).not.toContain("FAKE_LOG_PAYLOAD_DO_NOT_AUDIT");
      expect(serialized).not.toContain("FAKE_AI_GARBAGE");
      expect(serialized).not.toContain("FAKE_AI_BAD");
      expect(serialized).not.toContain("FAKE_UPSTREAM_BODY");
    },
  );

  it("writes no audit row on LLM_NOT_CONFIGURED", async () => {
    state.configJson = { enabled: false };
    const response = await postJson(analyzePost, fakeLogBody);
    expect(response.status).toBe(503);
    expect(state.audits).toHaveLength(0);
  });

  it("does not mask the original LLM error when audit logging throws", async () => {
    state.auditThrow = true;
    vi.stubGlobal("fetch", async () => {
      fakeNow += 50;
      return new Response("err", { status: 500 });
    });
    const response = await postJson(analyzePost, fakeLogBody);
    const body = (await response.json()) as { errors: { code: string }[] };
    expect(response.status).toBe(502);
    expect(body.errors[0]?.code).toBe("LLM_REQUEST_FAILED");
  });
});

describe("POST /api/soc/ai/remediation timing and audit", () => {
  it("excludes CISA KEV lookup time from durationMs and audits ok:true", async () => {
    state.kevDelayMs = 5000;
    vi.stubGlobal("fetch", async () => {
      fakeNow += 120;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: "FAKE_REMEDIATION_SUMMARY",
                playbooks: ["KB-VUL-01"],
                steps: [],
              }),
            },
          },
        ],
      });
    });

    const response = await postJson(remediationPost, fakeVulnBody);
    const body = (await response.json()) as { meta: Record<string, unknown> };
    expect(response.status).toBe(200);
    expect(body.meta.durationMs).toBe(120);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.data).toMatchObject({
      action: "SOC_AI_REMEDIATION",
      entityType: "AiRemediation",
      entityId: "vulnerability",
      afterJson: {
        ok: true,
        provider: "OPENAI_COMPAT",
        model: "soc-knowledge",
        durationMs: 120,
        playbooks: ["KB-VUL-01"],
        grounded: true,
      },
    });
    expect(JSON.stringify(state.audits[0]!.data)).not.toContain(
      "FAKE_REMEDIATION_SUMMARY",
    );
  });

  it("audits failure with knowledgeModel and no message, and survives audit failure", async () => {
    vi.stubGlobal("fetch", async () => {
      fakeNow += 275;
      return new Response("boom", { status: 500 });
    });

    const response = await postJson(remediationPost, fakeVulnBody);
    expect(response.status).toBe(502);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.data).toMatchObject({
      action: "SOC_AI_REMEDIATION",
      entityType: "AiRemediation",
      entityId: "vulnerability",
      afterJson: {
        ok: false,
        code: "LLM_REQUEST_FAILED",
        durationMs: 275,
        provider: "OPENAI_COMPAT",
        model: "soc-knowledge",
      },
    });
    expect(state.audits[0]!.data.afterJson).not.toHaveProperty("message");

    state.auditThrow = true;
    const second = await postJson(remediationPost, fakeVulnBody);
    expect(second.status).toBe(502);
  });

  it("writes no audit row when knowledge workspace is missing", async () => {
    delete state.configJson.knowledgeModel;
    const response = await postJson(remediationPost, fakeVulnBody);
    expect(response.status).toBe(503);
    expect(state.audits).toHaveLength(0);
  });
});
