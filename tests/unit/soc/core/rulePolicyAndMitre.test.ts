import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  socRule: {
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
  },
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

import {
  buildNavigatorLayer,
  computeMitreCoverageReport,
} from "@/server/soc/mitreService";
import {
  evaluateExclusionForAlert,
  EXCLUSION_TEMPLATES,
  PACE_RULE_CATALOG,
  RELEASE_A_RULE_CATALOG,
  validateExclusionSafety,
} from "@/server/soc/rulePolicy";
import {
  checkConnectedSilentSources,
  runCor01Correlation,
  runIam02Correlation,
} from "@/server/soc/thresholdMonitorService";
import {
  deleteOrArchiveSocRule,
  MITRE_TACTIC_IDS,
  resolveMitreTacticId,
  updateSocRule,
} from "@/server/soc/rulesService";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Controlled exclusions & rulePolicy", () => {
  it("provides EX-01..EX-04 templates and the full 30-rule PACE CSV catalog (+ OBS-03)", () => {
    expect(EXCLUSION_TEMPLATES.map((t) => t.id)).toEqual(["EX-01", "EX-02", "EX-03", "EX-04"]);
    expect(RELEASE_A_RULE_CATALOG).toBe(PACE_RULE_CATALOG);
    expect(PACE_RULE_CATALOG).toHaveLength(31);
    const byCode = new Map(PACE_RULE_CATALOG.map((r) => [r.code, r]));
    // Release A corrections vs official CSV
    expect(byCode.get("SOC-BF-001")?.mitreTechniqueId).toBe("T1110.001");
    expect(byCode.get("SOC-FIM-001")?.mitreTechniqueId).toBeNull();
    expect(byCode.get("LIN-01")?.mitreTechniqueId).toBe("T1098.004");
    expect(byCode.get("LIN-02")?.mitreTechniqueId).toBe("T1136.001");
    expect(byCode.get("IAM-01")?.mitreTechniqueId).toBe("T1098.007");
    expect(byCode.get("IAM-02")?.mitreTechniqueId).toBe("T1110.001");
    expect(byCode.get("WIN-01")?.mitreTechniqueId).toBe("T1685.005");
    expect(byCode.get("WIN-01")?.mitreTactic).toBe("Defense Impairment");
    expect(byCode.get("DEF-01")?.mitreTechniqueId).toBe("T1685");
    expect(byCode.get("DEF-01")?.mitreTactic).toBe("Defense Impairment");
    expect(byCode.get("OBS-01")?.mitreTechniqueId).toBeNull();
    expect(byCode.get("OBS-02")?.mitreTechniqueId).toBeNull();
    expect(byCode.get("COR-01")?.ruleKind).toBe("CORRELATION");
    expect(byCode.has("LOG-01")).toBe(false);
    // Release B & C missing-source GAP integrity
    expect(byCode.get("M365-01")?.validationStatus).toBe("GAP");
    expect(byCode.get("APP-01")?.validationStatus).toBe("GAP");
    expect(byCode.get("VUL-01")?.validationStatus).toBe("READY");
    expect(byCode.get("IAM-03")?.mitreTechniqueId).toBe("T1110.003");
  });

  it("runs IAM-02 exact-tuple correlation, COR-01 session->privilege correlation, and OBS-02 silent check", async () => {
    const now = new Date("2026-12-30T08:00:00Z");
    const lastFailMs = now.getTime() - 120_000;

    // IAM-02: matches exact (source.ip, user.name, wazuh.agent.id) only when success >= lastFail
    const iam02Search = vi
      .fn()
      .mockResolvedValueOnce({
        aggregations: {
          groups: {
            buckets: [
              {
                key: { "source.ip": "203.0.113.9", "user.name": "alice", "wazuh.agent.id": "001" },
                doc_count: 8,
                last_fail: { value: lastFailMs },
                last: { hits: { hits: [{ _source: { wazuh: { agent: { id: "001", name: "web01" } } } }] } },
              },
            ],
          },
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                "@timestamp": new Date(lastFailMs + 30_000).toISOString(),
                wazuh: { agent: { id: "001", name: "web01" } },
              },
            },
          ],
        },
      });
    const iamAlerts = await runIam02Correlation(now, iam02Search as never);
    expect(iamAlerts).toHaveLength(1);
    expect(iamAlerts[0]).toMatchObject({ ruleId: "PACE-IAM-02", mitreIds: ["T1110.001"], srcIp: "203.0.113.9" });
    // Verify second query strictly filters exact user.name & source.ip & wazuh.agent.id (no NAT mixup)
    const secondQueryStr = JSON.stringify(iam02Search.mock.calls[1]![1]);
    expect(secondQueryStr).toContain('"user.name":"alice"');
    expect(secondQueryStr).toContain('"source.ip":"203.0.113.9"');
    expect(secondQueryStr).toContain('"wazuh.agent.id":"001"');

    // COR-01: correlates privilege finding with preceding auth success within 30m
    const corSearch = vi
      .fn()
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _source: {
                "@timestamp": now.toISOString(),
                wazuh: { agent: { id: "002", name: "app01" }, rule: { title: "sudoers modified" } },
                user: { name: "bob" },
              },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        hits: {
          hits: [{ _source: { "@timestamp": new Date(now.getTime() - 60_000).toISOString(), source: { ip: "192.168.1.50" } } }],
        },
      });
    const corAlerts = await runCor01Correlation(now, corSearch as never);
    expect(corAlerts).toHaveLength(1);
    expect(corAlerts[0]).toMatchObject({ ruleId: "PACE-COR-01", mitreIds: [], agentId: "002" });

    // OBS-02: alerts when connected source returns zero events
    const notifyMock = vi.fn().mockResolvedValue({});
    const obsRes = await checkConnectedSilentSources(now, {
      prisma: {
        alertSource: {
          findMany: async () => [{ id: "s1", key: "wazuh-main", lastPolledAt: new Date(now.getTime() - 60_000) }],
        },
      } as never,
      search: (async () => ({ hits: { total: { value: 0 }, hits: [] } })) as never,
      notify: notifyMock,
    });
    expect(obsRes).toEqual({ checked: 1, silent: 1 });
    expect(notifyMock).toHaveBeenCalledWith(expect.objectContaining({ ruleId: "PACE-OBS-02" }));
  });

  it("rejects overly broad or empty exclusions", () => {
    expect(
      validateExclusionSafety({ isExclusion: true, wazuhRuleIds: [], conditions: "no filter" }).valid,
    ).toBe(false);
    expect(
      validateExclusionSafety({
        isExclusion: true,
        wazuhRuleIds: ["100500"],
        conditions: '{"srcIps":["0.0.0.0/0"]}',
      }).valid,
    ).toBe(false);
    expect(
      validateExclusionSafety({
        isExclusion: true,
        wazuhRuleIds: [],
        conditions: '{"agentIds":["root"]}',
      }).valid,
    ).toBe(false);

    const valid = validateExclusionSafety({
      isExclusion: true,
      wazuhRuleIds: ["100500"],
      conditions: '{"agentIds":["001"]}',
      owner: "System Admin",
      expiresAt: "2026-12-31T00:00:00Z",
      changeRef: "CHG-100",
    });
    expect(valid.valid).toBe(true);
    expect(valid.warnings).toHaveLength(0);
  });

  it("skips expired/archived exclusions, matches Wazuh 5.0 UUIDs, and bypasses P1/CRITICAL", () => {
    const now = new Date("2026-12-30T03:00:00Z");
    const uuid = "7ea5c859-c7c2-5ba9-bffa-fdf4f7aa2fda";
    const rules = [
      {
        id: "r-exp",
        code: "EX-OLD",
        enabled: true,
        isExclusion: true,
        wazuhRuleIds: [],
        nativeRuleUuids: [uuid],
        conditions: '{"agentIds":["001"]}',
        expiresAt: new Date("2026-12-29T00:00:00Z"),
        archivedAt: null,
      },
      {
        id: "r-arch",
        code: "EX-ARCH",
        enabled: true,
        isExclusion: true,
        wazuhRuleIds: [],
        nativeRuleUuids: [uuid],
        conditions: '{"agentIds":["001"]}',
        expiresAt: null,
        archivedAt: new Date("2026-12-29T00:00:00Z"),
      },
      {
        id: "r-live",
        code: "EX-01",
        enabled: true,
        isExclusion: true,
        wazuhRuleIds: [],
        nativeRuleUuids: [uuid],
        conditions: '{"agentIds":["001"]}',
        expiresAt: new Date("2026-12-31T00:00:00Z"),
        archivedAt: null,
      },
    ];

    expect(
      evaluateExclusionForAlert({ ruleId: uuid, ruleLevel: 8, agentId: "001", srcIp: null }, rules, now),
    ).toMatchObject({ action: "EXCLUDED", rule: { code: "EX-01" } });

    expect(
      evaluateExclusionForAlert({ ruleId: uuid, ruleLevel: 15, agentId: "001", srcIp: null }, rules, now),
    ).toMatchObject({ action: "BYPASSED_P1", rule: { code: "EX-01" } });

    expect(
      evaluateExclusionForAlert({ ruleId: uuid, ruleLevel: 8, agentId: "002", srcIp: null }, rules, now),
    ).toEqual({ action: "NONE" });
  });
});

describe("rulesService lifecycle", () => {
  it("supports 15 ATT&CK v20.2 tactics including Stealth (TA0005) and Defense Impairment (TA0112)", () => {
    expect(Object.keys(MITRE_TACTIC_IDS)).toHaveLength(15);
    expect(MITRE_TACTIC_IDS.Stealth).toBe("TA0005");
    expect(MITRE_TACTIC_IDS["Defense Impairment"]).toBe("TA0112");
    expect(resolveMitreTacticId("Defense Evasion")).toBe("TA0005");
  });

  it("increments revision and revokes VALIDATED -> READY when detection logic changes", async () => {
    const before = {
      id: "r1",
      revision: 3,
      validationStatus: "VALIDATED",
      wazuhRuleIds: ["100300"],
      nativeRuleUuids: [],
      conditions: "old",
      mitreTechniqueId: "T1110",
      mitreTactic: "Credential Access",
    };
    db.socRule.findUnique.mockResolvedValue(before);
    db.socRule.update.mockImplementation(({ data }) => Promise.resolve({ ...before, ...data }));

    const updated = await updateSocRule("r1", { wazuhRuleIds: ["100300", "100301"] });
    expect(updated).toMatchObject({ revision: 4, validationStatus: "READY" });
  });

  it("archives rules with history instead of deleting them", async () => {
    db.socRule.findUnique.mockResolvedValueOnce({
      id: "r-used",
      suppressedCount: 5,
      verifiedCount: 0,
      falsePositiveCount: 0,
      lastMatchedAt: null,
    });
    db.socRule.update.mockResolvedValueOnce({ id: "r-used", archivedAt: new Date(), enabled: false });
    await expect(deleteOrArchiveSocRule("r-used")).resolves.toMatchObject({ archived: true });
    expect(db.socRule.delete).not.toHaveBeenCalled();

    db.socRule.findUnique.mockResolvedValueOnce({
      id: "r-fresh",
      suppressedCount: 0,
      verifiedCount: 0,
      falsePositiveCount: 0,
      lastMatchedAt: null,
    });
    db.socRule.delete.mockResolvedValueOnce({ id: "r-fresh" });
    await expect(deleteOrArchiveSocRule("r-fresh")).resolves.toMatchObject({ archived: false });
  });
});

describe("MITRE ATT&CK v20.2 auditable coverage & Navigator export", () => {
  it("computes Validated / In-Scope pairs accurately and returns null when denominator is 0", () => {
    const empty = computeMitreCoverageReport([], []);
    expect(empty.validatedPct).toBeNull();
    expect(empty.inScopePairs).toBe(0);

    const now = new Date("2026-12-30T00:00:00Z");
    const report = computeMitreCoverageReport(
      [
        {
          id: "1",
          code: "SOC-BF-001",
          name: "SSH Brute Force",
          enabled: true,
          isExclusion: false,
          ruleKind: "CORRELATION",
          wazuhRuleIds: ["100300"],
          nativeRuleUuids: [],
          targetPlatforms: ["Ubuntu"],
          mitreTactic: "Credential Access",
          mitreTechniqueId: "T1110",
          validationStatus: "VALIDATED",
          lastTestedAt: new Date("2026-12-20T00:00:00Z"),
        },
        {
          id: "2",
          code: "SOC-OLD-001",
          name: "Expired test rule",
          enabled: true,
          isExclusion: false,
          ruleKind: "DETECTION",
          wazuhRuleIds: ["100401"],
          nativeRuleUuids: [],
          targetPlatforms: ["Ubuntu"],
          mitreTactic: "Privilege Escalation",
          mitreTechniqueId: "T1078.003",
          validationStatus: "VALIDATED",
          lastTestedAt: new Date("2026-10-01T00:00:00Z"),
        },
        {
          id: "3",
          code: "IAM-01",
          name: "Privileged group add",
          enabled: true,
          isExclusion: false,
          ruleKind: "DETECTION",
          wazuhRuleIds: [],
          nativeRuleUuids: [],
          targetPlatforms: ["AD", "Ubuntu"],
          mitreTactic: "Persistence",
          mitreTechniqueId: "T1098.007",
          validationStatus: "GAP",
        },
      ],
      [{ id: "T1110.001", count: 99 }],
      { attackVersion: "v20.2", now },
    );

    expect(report.inScopePairs).toBe(4);
    expect(report.validatedPairs).toBe(1);
    expect(report.validatedPct).toBe(25);
    expect(report.gaps.map((g) => g.state)).toEqual(["TEST_EXPIRED", "MISSING_SOURCE"]);

    const nav = buildNavigatorLayer(
      [
        {
          code: "SOC-BF-001",
          mitreTechniqueId: "T1110",
          validationStatus: "VALIDATED",
          enabled: true,
          isExclusion: false,
        },
      ],
      [{ id: "T1110", count: 12 }],
      "v20.2",
    );
    expect(nav.versions.attack).toBe("20.2");
    expect(nav.techniques[0]).toMatchObject({ techniqueID: "T1110", score: 3, color: "#10b981" });
    expect(JSON.stringify(nav)).not.toContain("192.168.");
  });
});
