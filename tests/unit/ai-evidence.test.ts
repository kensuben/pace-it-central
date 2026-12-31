import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ provider: "OPENAI_COMPAT" }));
vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    integrationConfig: {
      findUnique: async () => ({ configJson: { enabled: true, provider: state.provider, baseUrl: "https://10.0.0.5/api/v1/openai", model: "soc-triage", knowledgeModel: "soc-knowledge" }, isEnabled: true, secretsEnc: null }),
    },
    auditLog: { create: async () => undefined },
  }),
}));
vi.mock("@/server/auth", () => ({ requireRole: async () => ({ id: `u-${Math.random()}`, username: "mau" }) }));
vi.mock("@/server/soc/ctiEnrichmentService", () => ({ lookupCisaKev: async () => false }));

import { POST as analyze } from "@/app/api/soc/ai/analyze/route";
import { POST as remediate } from "@/app/api/soc/ai/remediation/route";
import { compactLogs, evidenceBudget } from "@/server/ai/evidence";

const post = (route: (request: Request) => Promise<Response>, body: unknown) => route(new Request("http://soc/api", { method: "POST", body: JSON.stringify(body) }));
let prompt = "";
function answer(content: unknown) {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    prompt = (JSON.parse(String(init.body)) as { messages: { content: string }[] }).messages.at(-1)!.content;
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  });
}
const row = (message: string, extra = {}) => ({ id: "x", timestamp: "2026-12-30T09:43:21Z", level: "debug", source: "host", agent: "may-mau", srcIp: null, user: null, message, fullLog: message.repeat(5), ruleId: "unknown", ruleLevel: 0, ...extra });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  state.provider = "OPENAI_COMPAT";
});

it("collapses repeats that differ only in numbers, but keeps sources apart", () => {
  const { logs, stats } = compactLogs(
    [row("Failed password port 5001", { srcIp: "203.0.113.1" }), row("Failed password port 5002", { srcIp: "203.0.113.1" }), row("Failed password port 5003", { srcIp: "203.0.113.2" })],
    5000,
  );
  expect(logs.map((log) => log.repeated)).toEqual([2, undefined]);
  expect(stats).toEqual({ received: 3, covered: 3, groups: 2 });
});

it("keeps the most severe event when the budget runs out", () => {
  const noise = Array.from({ length: 49 }, (_, i) => row(`su kien thuong ${String.fromCharCode(97 + (i % 26))}${i > 25 ? "z" : ""} ${"noi dung ".repeat(25)}`));
  const { logs, stats } = compactLogs([...noise, row("Tao tai khoan admin", { ruleLevel: 12 })], 2000);
  expect(logs[0]!.message).toBe("Tao tai khoan admin");
  expect(JSON.stringify(logs).length).toBeLessThan(2100);
  expect(stats.covered).toBeLessThan(stats.received);
});

it("fits 50 firewall events in the local window and tells the analyst what was read", async () => {
  answer({ summary: "ok", riskLevel: "LOW", riskScore: 5 });
  const logs = Array.from({ length: 50 }, (_, i) => row(`[UFW BLOCK] IN=eth0 MAC=00:15:5d:01:03:4e SRC=203.0.113.${i} DST=192.0.2.4 ${"PREC=0x00 ".repeat(60)}`, { srcIp: `203.0.113.${i}` }));
  const body = (await (await post(analyze, { type: "logs", logs })).json()) as { meta: { evidence: { received: number; covered: number } } };
  expect(prompt.length).toBeLessThan(6500);
  expect(body.meta.evidence.received).toBe(50);
  expect(body.meta.evidence.covered).toBeLessThan(50);
});

it("does not limit hosted providers to the local budget, and clamps the setting", () => {
  expect(evidenceBudget("ANTHROPIC")).toBe(100_000);
  expect(evidenceBudget("OPENAI_COMPAT")).toBe(5000);
  vi.stubEnv("LLM_LOCAL_EVIDENCE_CHARS", "12000");
  expect(evidenceBudget("OPENAI_COMPAT")).toBe(12_000);
  vi.stubEnv("LLM_LOCAL_EVIDENCE_CHARS", "5");
  expect(evidenceBudget("OPENAI_COMPAT")).toBe(1000);
});

it("accepts the shapes a small model really returns for a fix", async () => {
  answer({
    summary: ["Quét cổng từ Internet", "Đã bị chặn"], playbooks: "KB-NET-01: Quét cổng", immediate: "Kiểm tra IP nguồn\nXem firewall",
    steps: ["Xem log", { step: 2, description: "Kiểm tra cổng", command: ["sudo ss -ltnp"] }, { action: "Dọn", command: "rm -rf /x" }, { action: "Chờ", command: "None" }],
    verify: null, missingInfo: { ip: "IP nguồn" },
  });
  const response = await post(remediate, { type: "logs", logs: [row("[UFW BLOCK]")] });
  const { data } = (await response.json()) as { data: Record<string, unknown> };
  expect(response.status).toBe(200);
  expect(data).toMatchObject({
    summary: "Quét cổng từ Internet\nĐã bị chặn", playbooks: ["KB-NET-01"], grounded: true, immediate: ["Kiểm tra IP nguồn", "Xem firewall"], verify: [], rollback: [], missingInfo: ["IP nguồn"],
    steps: [
      { action: "Xem log", command: null, commandRemoved: false },
      { action: "2: Kiểm tra cổng", command: "sudo ss -ltnp", commandRemoved: false },
      { action: "Dọn", command: null, commandRemoved: true },
      { action: "Chờ", command: null, commandRemoved: false },
    ],
  });
});

it("still rejects an answer with no content", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  answer({ playbooks: ["KB-NET-01"], steps: [] });
  expect((await post(remediate, { type: "logs", logs: ["x"] })).status).toBe(502);
  answer({ summary: "ok", riskLevel: "BANANA", riskScore: 5 });
  expect((await post(analyze, { type: "logs", logs: ["x"] })).status).toBe(502);
});

it("accepts loose types in an analysis", async () => {
  answer({ summary: "ok", riskLevel: "high", riskScore: "72.4", threats: [{ name: "Quét cổng", mitreId: "T1046 - Network Service Discovery" }, "Khác"], insights: "Một dòng", recommendations: null });
  const { data } = (await (await post(analyze, { type: "logs", logs: ["x"] })).json()) as { data: Record<string, unknown> };
  expect(data).toMatchObject({ riskLevel: "HIGH", riskScore: 72, insights: ["Một dòng"], recommendations: [], threats: [{ mitreId: "T1046" }, { name: "Khác", mitreId: null }] });
});
