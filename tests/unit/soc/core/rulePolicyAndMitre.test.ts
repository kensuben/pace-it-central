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
  RELEASE_A_RULE_CATALOG,
  validateExclusionSafety,
} from "@/server/soc/rulePolicy";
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
  it("provides EX-01..EX-04 templates and revised Release A catalog", () => {
    expect(EXCLUSION_TEMPLATES.map((t) => t.id)).toEqual(["EX-01", "EX-02", "EX-03", "EX-04"]);
    expect(RELEASE_A_RULE_CATALOG.some((r) => r.code === "IAM-01")).toBe(true);
    expect(RELEASE_A_RULE_CATALOG.some((r) => r.code === "OBS-01" && r.mitreTechniqueId === null)).toBe(true);
    expect(RELEASE_A_RULE_CATALOG.some((r) => r.code === "SOC-FIM-001" && r.mitreTechniqueId === null)).toBe(true);
    expect(RELEASE_A_RULE_CATALOG.some((r) => r.code === "DEF-01" && r.mitreTactic === "Defense Impairment")).toBe(true);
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
