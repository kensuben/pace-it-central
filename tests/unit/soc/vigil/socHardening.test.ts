import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {} as Record<string, unknown>,
  cti: { kevListed: false } as Record<string, unknown>,
  llm: null as Record<string, unknown> | null,
  notify: vi.fn(),
  execute: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getPrismaClient: () => mocks.db }));
vi.mock("@/server/soc/notifierService", () => ({ notifyAlert: mocks.notify }));
vi.mock("@/server/soc/activeResponseService", () => ({ executeApprovedAction: mocks.execute }));
vi.mock("@/server/soc/ctiEnrichmentService", () => ({
  enrichCveContext: async () => ({
    cvssScore: 5, vendorPriority: "MEDIUM", packageName: "openssl", epssScore: 0.01, references: [], evidence: [], ...mocks.cti,
  }),
  lookupCisaKev: vi.fn(),
  lookupFirstEpssBatch: vi.fn(),
}));
vi.mock("@/server/ai/llmProvider", async (original) => ({
  ...(await original<typeof import("@/server/ai/llmProvider")>()),
  getLlmConfig: async () => (mocks.llm ? { provider: "OPENAI_COMPAT", model: "soc-triage" } : null),
  generateJsonWithLlm: async () => ({ data: mocks.llm }),
}));

import { createRedactor } from "@/server/ai/redact";
import { requiresTotpSetup } from "@/server/auth";
import { createWazuhAdapter } from "@/server/soc/alertSources/wazuhAdapter";
import { decideApproval, updateCase } from "@/server/soc/caseService";
import { rescanOpenVulnerabilityCases } from "@/server/soc/ctiRescanService";
import { checkStaleHostMetrics } from "@/server/soc/hostHealthAlertService";
import { getMetricsIngestToken, verifyMetricsIngestBearer } from "@/server/soc/metricsIngestService";
import { buildThresholdQuery, runThresholdMonitors, THRESHOLD_RULES } from "@/server/soc/thresholdMonitorService";
import { buildTriagePrompt, triageAlert, validateAiDecisionAgainstEvidence } from "@/server/soc/vigilEngine";

const actor = { id: "u1", username: "ana" };
const verdict = (value: string, confidence: number) => ({
  verdict: value, confidence, riskScore: 5, summary: "s", recommendedActions: [], proposedAction: null,
});
let created: Record<string, unknown>[];
let alertUpdates: Record<string, unknown>[];
let caseRuns: Record<string, unknown>[];

function setup(patch: Record<string, unknown> = {}, options: { mode?: string; matchMethod?: string; rules?: unknown[]; asset?: unknown } = {}) {
  created = [];
  alertUpdates = [];
  caseRuns = [];
  const alert = {
    id: "a1", externalId: "x", ruleId: "r1", ruleLevel: 8, ruleDescription: "Vulnerability", ruleGroups: [], mitreIds: [],
    agentId: "001", agentName: "demo", srcIp: null, severity: "MEDIUM", sourceRuleLevel: "medium", sourceKind: "WCS_FINDING",
    eventClass: "VULNERABILITY", cveId: "CVE-2026-1111", packageName: "openssl", packageVersion: "1", occurredAt: new Date(),
    rawJson: {}, ...patch,
  };
  const db: Record<string, unknown> = {
    socAlertEvent: {
      updateMany: async () => ({ count: 1 }),
      findUniqueOrThrow: async () => alert,
      update: async ({ data }: { data: Record<string, unknown> }) => alertUpdates.push(data),
    },
    socRule: { findMany: async () => options.rules ?? [], update: async () => ({}) },
    socCase: {
      findFirst: async () => null,
      update: async ({ data }: { data: Record<string, unknown> }) => data,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: "c1", caseNumber: 1, ticketId: null, ...data };
      },
    },
    socCaseRun: { create: async ({ data }: { data: Record<string, unknown> }) => caseRuns.push(data) },
    socApprovalAction: { findFirst: async () => null, create: async () => ({}) },
    itTicket: { create: async () => ({ id: "t1" }) },
    auditLog: { create: async () => ({}) },
    deviceSocLink: {
      findUnique: async () => ({
        matchMethod: options.matchMethod ?? "MANUAL",
        deviceInstance: { id: "d1", assetProfile: options.asset ?? null },
      }),
    },
    integrationConfig: { findUnique: async () => ({ configJson: { investigationV2Mode: options.mode ?? "enforce" } }) },
  };
  db.$transaction = async (run: (tx: unknown) => unknown) => run(db);
  mocks.db = db;
}

beforeEach(() => {
  mocks.cti = { kevListed: false };
  mocks.llm = null;
  mocks.notify.mockReset().mockResolvedValue({});
  mocks.execute.mockReset();
});

describe("A2 — the model cannot hide exploited or prioritised findings", () => {
  it.each(["enforce", "shadow", "off"])("keeps a KEV finding the model calls benign (%s)", async (mode) => {
    mocks.cti = { kevListed: true };
    mocks.llm = verdict("benign", 100);
    setup({}, { mode });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NEEDS_YOU", caseId: "c1" });
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ kevListed: true }));
  });

  it("does not let the model dismiss an ordinary CVE, but still dismisses ordinary noise", async () => {
    mocks.llm = verdict("noise", 100);
    setup();
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NOT_PICKED_UP" });
    setup({ eventClass: "SECURITY_EVENT", cveId: null, packageName: null, ruleGroups: ["ssh"] });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "DISMISSED_NOISE" });
  });

  it("can keep the model out of automatic triage", async () => {
    vi.stubEnv("SOC_AUTO_TRIAGE_LLM", "false");
    mocks.llm = verdict("noise", 100);
    setup({ eventClass: "SECURITY_EVENT", cveId: null, packageName: null, ruleGroups: ["ssh"] });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NOT_PICKED_UP", usedLlm: false });
    vi.unstubAllEnvs();
  });

  it("applies an exclusion rule to an ordinary finding, but bypasses both KEV and P1 (level >= 15)", async () => {
    const rules = [{ id: "ex1", code: "EX", enabled: true, isExclusion: true, wazuhRuleIds: ["r1"], conditions: "x" }];
    setup({}, { rules });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "EXCLUDED" });

    mocks.cti = { kevListed: true };
    setup({}, { rules });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NEEDS_YOU" });
    expect(JSON.stringify(caseRuns[0])).toContain("Bypassed exclusion EX");

    mocks.cti = { kevListed: false };
    setup({ eventClass: "SECURITY_EVENT", cveId: null, packageName: null, ruleLevel: 15, severity: "CRITICAL" }, { rules });
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NEEDS_YOU" });
    expect(JSON.stringify(caseRuns[0])).toContain("P1");
  });
});

describe("A6 — only a person sets P1", () => {
  const event = { eventClass: "SECURITY_EVENT", cveId: null, packageName: null, ruleGroups: ["ssh"] };

  it("turns a malicious verdict into an urgent confirmation request", async () => {
    mocks.llm = verdict("malicious", 95);
    setup(event);
    await expect(triageAlert("a1")).resolves.toMatchObject({ outcome: "NEEDS_YOU" });
    expect(created[0]).toMatchObject({ priority: "P2" });
    expect((created[0]!.assessmentJson as { reasonCodes: string[] }).reasonCodes).toContain("AI_SUGGESTS_P1_CONFIRMATION");
    expect((created[0]!.reviewDueAt as Date).getTime() - Date.now()).toBeLessThanOrEqual(3_600_000);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("requires a reason and audits a human priority change", async () => {
    await expect(updateCase("c1", { priority: "P1" }, actor)).rejects.toMatchObject({ status: 400 });
    const update = vi.fn();
    const audit = vi.fn();
    const db: Record<string, unknown> = {
      socCase: { findUnique: async () => ({ id: "c1", status: "OPEN", priority: "P2", assessmentJson: { a: 1 } }), update },
      auditLog: { create: audit, findMany: async () => [] },
    };
    db.$transaction = async (run: (tx: unknown) => unknown) => run(db);
    mocks.db = db;
    await updateCase("c1", { priority: "P1", note: "confirmed" }, actor);
    expect(update.mock.calls[0]![0].data).toMatchObject({ priority: "P1", assessmentJson: { a: 1, priorityOverride: { to: "P1", by: "ana" } } });
    expect(audit.mock.calls.map(([call]) => call.data.action)).toContain("SOC_CASE_PRIORITY_CHANGED");
  });
});

describe("A7 / A10 — evidence and redaction", () => {
  it("asks for claims, lists evidence and masks personal data in the prompt", () => {
    const prompt = buildTriagePrompt(
      { alert: { fullLog: "user=an@example.com password=Sup3rSecret! tel 0912345678 from 203.0.113.5" }, context: null } as never,
      [{ id: "ev-1", key: "k", value: "an@example.com", state: "VERIFIED" } as never],
    );
    expect(prompt).toContain("evidenceIds");
    expect(prompt).toContain("ev-1");
    expect(prompt).not.toMatch(/an@example\.com|Sup3rSecret|0912345678/);
    expect(prompt.match(/\[EMAIL_1\]/g)).toHaveLength(2);
    expect(prompt).toContain("203.0.113.5");
  });

  it("masks tokens, keys and URL credentials without touching ordinary numbers", () => {
    const { text, value } = createRedactor();
    expect(text("Authorization: Bearer abcdefghijkl")).not.toContain("abcdefghijkl");
    expect(text("postgres://app:hunter22@db/x")).toBe("postgres://[URL_CREDENTIAL_1]@db/x");
    expect(text("CCCD 079123456789")).toBe("CCCD [CCCD_1]");
    expect(text("ts 1767060000000 pid 12345 CVE-2026-146241 10.0.0.12")).toBe("ts 1767060000000 pid 12345 CVE-2026-146241 10.0.0.12");
    expect(value({ apiKey: "zzz", nested: [{ user: "b@example.com" }] })).toEqual({ apiKey: "[SECRET_1]", nested: [{ user: "[EMAIL_1]" }] });
  });

  it("drops a VERIFIED claim that cites no evidence", () => {
    const decision = { ...verdict("benign", 90), claims: [{ text: "x", status: "VERIFIED", evidenceIds: [] }, { text: "y", status: "INFERRED", evidenceIds: [] }] };
    const result = validateAiDecisionAgainstEvidence(decision as never, new Set(["ev-1"]));
    expect(result.rejectedClaimCount).toBe(1);
    expect(result.decision.claims).toHaveLength(1);
  });
});

describe("A8 / A9 — asset context", () => {
  const asset = { exposure: "INTERNET_REACHABLE", businessTier: "PRODUCTION" };

  it("scores with a confirmed asset and ignores a guessed one", async () => {
    mocks.cti = { kevListed: true };
    setup({}, { asset });
    await triageAlert("a1");
    expect(created[0]).toMatchObject({ assetLinkStatus: "LINKED_VERIFIED", priority: "P1" });
    expect(created[0]!.environmentalRisk).not.toBe("UNKNOWN");
    for (const matchMethod of ["IP", "HOSTNAME"]) {
      setup({}, { asset, matchMethod });
      await triageAlert("a1");
      expect(created[0]).toMatchObject({ assetLinkStatus: "CANDIDATE", environmentalRisk: "UNKNOWN", priority: "P2" });
    }
  });
});

describe("A3 / A4 / A12 — nothing goes missing silently", () => {
  it("reports one silent host among 500", async () => {
    const now = new Date();
    const rows = Array.from({ length: 500 }, (_, i) => ({
      agentId: String(i),
      _max: { agentName: `h${i}`, hostname: null, sampledAt: new Date(now.getTime() - (i === 7 ? 600 : 1) * 60_000) },
    }));
    mocks.db = { socAgentMetric: { groupBy: async () => rows } };
    await expect(checkStaleHostMetrics(now)).resolves.toEqual({ checked: 500, alerted: 1 });
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ agentName: "h7" }));
  });

  it("keeps re-reading 15 minutes and reads the Wazuh 5.0 MITRE mapping", async () => {
    const source = {
      "@timestamp": new Date().toISOString(),
      wazuh: { rule: { id: "u", level: "high", mitre: { technique: { id: ["T1078"] }, subtechnique: { id: ["T1078.003"] } } } },
    };
    const adapter = createWazuhAdapter({
      loadConfig: async () => ({ url: "https://indexer.test:9200", username: "u", password: "p" }),
      transport: async () => ({ hits: { hits: [{ _id: "1", _source: source }] } }),
    });
    const result = await adapter.fetchRecentAlerts(new Date(Date.now() - 3_600_000));
    if (!result.available) throw new Error("unavailable");
    expect((Date.now() - result.resumeFrom.getTime()) / 60_000).toBeCloseTo(15, 0);
    expect(result.alerts[0]!.mitreIds).toEqual(["T1078.003", "T1078"]);
  });

  it("accepts the derived metrics token only during SOC_METRICS_ACCEPT_DERIVED transition", () => {
    vi.stubEnv("JWT_SECRET", "test-jwt-secret-that-is-definitely-at-least-32-chars-long");
    vi.stubEnv("SOC_METRICS_INGEST_TOKEN", "");
    const derived = getMetricsIngestToken();
    expect(verifyMetricsIngestBearer(`Bearer ${derived}`)).toBe(true);
    vi.stubEnv("SOC_METRICS_INGEST_TOKEN", "dedicated-new-token-123456");
    vi.stubEnv("SOC_METRICS_ACCEPT_DERIVED", "");
    expect(verifyMetricsIngestBearer(`Bearer ${derived}`)).toBe(false);
    expect(verifyMetricsIngestBearer("Bearer dedicated-new-token-123456")).toBe(true);
    vi.stubEnv("SOC_METRICS_ACCEPT_DERIVED", "true");
    expect(verifyMetricsIngestBearer(`Bearer ${derived}`)).toBe(true);
    expect(verifyMetricsIngestBearer("Bearer wrong-token-12345678")).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("A5 — KEV and EPSS rescan", () => {
  it("escalates once, keeps a human priority and survives a feed outage", async () => {
    const socCase: Record<string, unknown> = { id: "c1", caseNumber: 4, status: "OPEN", priority: "P3", remediationKey: "k", assessmentJson: {} };
    mocks.db = {
      socAlertEvent: { findMany: async () => [{ caseId: "c1", cveId: "CVE-2026-1" }, { caseId: "c1", cveId: "CVE-2026-2" }] },
      socCase: { findUnique: async () => socCase, update: async ({ data }: { data: object }) => Object.assign(socCase, data) },
      auditLog: { create: async () => ({}) },
      $transaction: (all: Promise<unknown>[]) => Promise.all(all),
    };
    const epss = async () => new Map<string, number>();
    await expect(rescanOpenVulnerabilityCases({ kev: async () => null, epss })).resolves.toMatchObject({ escalated: 0, feedAvailable: false });
    const kev = async (cve: string) => cve === "CVE-2026-2";
    await expect(rescanOpenVulnerabilityCases({ kev, epss })).resolves.toMatchObject({ escalated: 1 });
    expect(socCase.priority).toBe("P2");
    await expect(rescanOpenVulnerabilityCases({ kev, epss })).resolves.toMatchObject({ escalated: 0 });
    Object.assign(socCase, { priority: "P4", assessmentJson: { priorityOverride: { to: "P4" } } });
    await expect(rescanOpenVulnerabilityCases({ kev, epss })).resolves.toMatchObject({ escalated: 1 });
    expect(socCase.priority).toBe("P4");
    expect(mocks.notify).toHaveBeenCalledTimes(2);
  });
});

describe("A11 — failed logon thresholds", () => {
  const bucket = (count: number, users: number, perUser?: Array<{ key: string; doc_count: number }>) => ({
    key: { "source.ip": "203.0.113.5", "user.name": "root", "wazuh.agent.id": "001" },
    doc_count: count,
    users: { value: users },
    ...(perUser ? { per_user: { buckets: perUser } } : {}),
    last: { hits: { hits: [{ _source: { wazuh: { agent: { id: "001", name: "web" } } } }] } },
  });
  const run = (
    count: number,
    users: number,
    now = new Date("2026-12-30T01:05:00Z"),
    perUser?: Array<{ key: string; doc_count: number }>,
  ) =>
    runThresholdMonitors(now, (async () => ({ aggregations: { groups: { buckets: [bucket(count, users, perUser)] } } })) as never);

  it("fires at 8, not at 7, and separates guessing from IAM-03 spraying (>=10 users, <=3 each)", async () => {
    expect(await run(7, 1)).toHaveLength(0);
    expect((await run(8, 1)).map((a) => a.mitreIds[0])).toEqual(["T1110.001"]);
    const sprayAccounts = Array.from({ length: 10 }, (_, i) => ({ key: `u${i}`, doc_count: 1 }));
    expect((await run(10, 10, new Date("2026-12-30T01:05:00Z"), sprayAccounts)).map((a) => a.mitreIds[0])).toEqual([
      "T1110.001",
      "T1110.003",
    ]);
    // 10 accounts present, but only 2 have <=3 failures (rest are noisy brute force) -> do not fire IAM-03
    const noisyAccounts = Array.from({ length: 10 }, (_, i) => ({ key: `u${i}`, doc_count: i < 2 ? 1 : 6 }));
    expect((await run(50, 10, new Date("2026-12-30T01:05:00Z"), noisyAccounts)).map((a) => a.mitreIds[0])).toEqual([
      "T1110.001",
    ]);
  });

  it("reuses one ID per hour so repeats are dropped by the unique key", async () => {
    const [first] = await run(8, 1);
    const [again] = await run(20, 1, new Date("2026-12-30T01:40:00Z"));
    const [later] = await run(8, 1, new Date("2026-12-30T02:01:00Z"));
    expect(again!.externalId).toBe(first!.externalId);
    expect(later!.externalId).not.toBe(first!.externalId);
    expect(JSON.stringify(buildThresholdQuery(THRESHOLD_RULES[0]!, new Date()))).toContain('"size":1000');
  });
});

describe("A13 — dispatch outside the transaction", () => {
  it("claims, sends once with no transaction open, then records the result", async () => {
    let open = 0;
    let status = "PENDING";
    const update = vi.fn();
    const db: Record<string, unknown> = {
      socApprovalAction: {
        findUnique: async () => ({ id: "p1", caseId: "c1", actionType: "RESTART_AGENT", case: { status: "NEEDS_APPROVAL" } }),
        updateMany: async ({ data }: { data: { status: string } }) => {
          if (status !== "PENDING") return { count: 0 };
          status = data.status;
          return { count: 1 };
        },
        update,
        count: async () => 0,
      },
      socCase: { updateMany: async () => ({}) },
      socAlertEvent: { updateMany: async () => ({}) },
      auditLog: { create: async () => ({}) },
    };
    db.$transaction = async (work: (tx: unknown) => unknown) => {
      open += 1;
      try {
        return await work(db);
      } finally {
        open -= 1;
      }
    };
    mocks.db = db;
    mocks.execute.mockImplementation(async () => {
      expect(open).toBe(0);
      return { status: "EXECUTED", executed: true, message: "ok" };
    });
    await decideApproval("p1", { decision: "APPROVE" }, actor);
    await expect(decideApproval("p1", { decision: "APPROVE" }, actor)).rejects.toMatchObject({ status: 409 });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0].data.executionResult).toMatchObject({ status: "EXECUTED" });
  });
});

describe("A18 — mandatory 2FA", () => {
  it("covers privileged password sessions only and has a break-glass switch", () => {
    expect(requiresTotpSetup({ role: "ADMIN", totpEnabled: false }, "PASSWORD")).toBe(true);
    expect(requiresTotpSetup({ role: "SOC_ANALYST", totpEnabled: true }, "PASSWORD")).toBe(false);
    expect(requiresTotpSetup({ role: "ADMIN", totpEnabled: false }, "OIDC")).toBe(false);
    expect(requiresTotpSetup({ role: "VIEWER", totpEnabled: false }, "PASSWORD")).toBe(false);
    vi.stubEnv("REQUIRE_PRIVILEGED_2FA", "false");
    expect(requiresTotpSetup({ role: "ADMIN", totpEnabled: false }, "PASSWORD")).toBe(false);
    vi.unstubAllEnvs();
  });
});
