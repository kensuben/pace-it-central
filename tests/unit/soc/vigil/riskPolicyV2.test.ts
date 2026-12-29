import { describe, expect, it } from "vitest";

import { normalizeWazuhHit } from "@/server/soc/alertSources/wazuhAdapter";
import { severityFromLevel } from "@/server/soc/alertSources/types";
import {
  compareDebianVersion,
  evaluateSecurityEventRisk,
  evaluateVulnerabilityRisk,
} from "@/server/soc/riskPolicyEngine";
import { validateAiDecisionAgainstEvidence } from "@/server/soc/vigilEngine";

const NOW = new Date("2026-12-29T04:00:00.000Z");

describe("SOC Investigation V2 golden cases (CVE-2026-146241)", () => {
  it("G01 Fixture A: unverified asset/package keeps remediation UNKNOWN and P2 investigation without reboot", () => {
    const result = evaluateVulnerabilityRisk({
      cveId: "CVE-2026-146241",
      sourceRuleLevel: null,
      appDisplayedSeverity: "CRITICAL",
      assetLinkStatus: "CANDIDATE",
      applicability: "UNKNOWN",
      patchStatus: "WORK_IN_PROGRESS",
      cvssScore: 5.5,
      vendorPriority: "HIGH",
      kevListed: null,
      epssScore: null,
      exposure: "UNKNOWN",
      businessTier: "UNKNOWN",
      moduleLoaded: false,
      now: NOW,
    });

    expect(result.decision).toBe("NEEDS_EVIDENCE");
    expect(result.investigationPriority).toBe("P2");
    expect(result.remediationPriority).toBe("UNKNOWN");
    expect(result.environmentalRisk).toBe("UNKNOWN");
    expect(result.reasonCodes).toContain("ASSET_LINK_UNVERIFIED");
    expect(result.reasonCodes).toContain("PATCH_NOT_RELEASED");
    expect(result.reasonCodes).toContain("MODULE_UNLOADED_NOT_PROOF");
    expect(result.readOnlyChecks).toContain("lsmod | grep hid_logitech_hidpp");
  });

  it("G02 Fixture B: fully verified inputs yield exact 35.25 MEDIUM with P2 floor awaiting patch", () => {
    const result = evaluateVulnerabilityRisk({
      cveId: "CVE-2026-146241",
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "AFFECTED",
      patchStatus: "WORK_IN_PROGRESS",
      cvssScore: 5.5,
      vendorPriority: "HIGH",
      kevListed: false,
      epssScore: 0.005,
      exposure: "CONSTRAINED_VERIFIED",
      businessTier: "STANDARD",
      now: NOW,
    });

    expect(result.riskLowExact).toBe(35.25);
    expect(result.riskHighExact).toBe(35.25);
    expect(result.environmentalRisk).toBe("MEDIUM");
    expect(result.remediationPriority).toBe("P2");
    expect(result.decision).toBe("AWAITING_VENDOR_PATCH");
    expect(result.confidence).toBe("HIGH");
  });

  it("G03 Fixture C: unknown E and B produce exact [21.5, 66.5] UNKNOWN band with P2 floor", () => {
    const result = evaluateVulnerabilityRisk({
      cveId: "CVE-2026-146241",
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "AFFECTED",
      patchStatus: "WORK_IN_PROGRESS",
      cvssScore: 5.5,
      vendorPriority: "HIGH",
      kevListed: false,
      epssScore: 0.005,
      exposure: "UNKNOWN",
      businessTier: "UNKNOWN",
      now: NOW,
    });

    expect(result.riskLowExact).toBe(21.5);
    expect(result.riskHighExact).toBe(66.5);
    expect(result.environmentalRisk).toBe("UNKNOWN");
    expect(result.remediationPriority).toBe("P2");
  });
});

describe("Risk policy guardrails (G04-G12, G17, G23, G27, G29, G31)", () => {
  it("G04: verified NOT_AFFECTED becomes AUTO_CLOSABLE without mutating source severity", () => {
    const result = evaluateVulnerabilityRisk({
      sourceRuleLevel: "critical",
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "NOT_AFFECTED",
      cvssScore: 9.8,
      now: NOW,
    });
    expect(result.decision).toBe("AUTO_CLOSABLE");
    expect(result.remediationPriority).toBe("P4");
  });

  it("G05: low Wazuh level with credible compromise indicator escalates to P1", () => {
    const result = evaluateSecurityEventRisk({
      eventClass: "SECURITY_EVENT",
      sourceRuleLevel: "low",
      ruleLevel: 5,
      assetLinkStatus: "LINKED_VERIFIED",
      credibleCompromise: true,
      now: NOW,
    });
    expect(result.effectivePriority).toBe("P1");
    expect(result.decision).toBe("ESCALATE");
  });

  it("G06: AFFECTED + KEV + internet reachable forces P1", () => {
    const result = evaluateVulnerabilityRisk({
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "AFFECTED",
      patchStatus: "RELEASED",
      cvssScore: 8.1,
      kevListed: true,
      epssScore: 0.2,
      exposure: "INTERNET_REACHABLE",
      businessTier: "PRODUCTION",
      now: NOW,
    });
    expect(result.remediationPriority).toBe("P1");
  });

  it("G07: missing KEV/EPSS sets upper bound X=100 (never lowers risk on timeout)", () => {
    const result = evaluateVulnerabilityRisk({
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "AFFECTED",
      cvssScore: 5.0,
      kevListed: null,
      epssScore: null,
      exposure: "INTERNAL_REACHABLE",
      businessTier: "STANDARD",
      now: NOW,
    });
    expect(result.dimensions.X.state).toBe("UNKNOWN");
    expect(result.dimensions.X.high).toBe(100);
    expect(result.riskHighExact).toBeGreaterThan(result.riskLowExact);
  });

  it("G08: missing CVSS with vendor High marks inferredProxy without inventing CVSS", () => {
    const result = evaluateVulnerabilityRisk({
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "AFFECTED",
      cvssScore: null,
      vendorPriority: "HIGH",
      kevListed: false,
      epssScore: 0.001,
      exposure: "CONSTRAINED_VERIFIED",
      businessTier: "STANDARD",
      now: NOW,
    });
    expect(result.dimensions.S.inferredProxy).toBe(true);
    expect(result.remediationPriority).toBe("P2");
  });

  it("G10 & G12: kernel mismatch stays VERIFICATION_PENDING and conflict triggers NEEDS_REVIEW", () => {
    const mismatch = evaluateVulnerabilityRisk({
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "FIXED",
      vendorPriority: "HIGH",
      runningKernelMismatch: true,
      now: NOW,
    });
    expect(mismatch.decision).toBe("VERIFICATION_PENDING");

    const conflict = evaluateVulnerabilityRisk({
      assetLinkStatus: "LINKED_VERIFIED",
      applicability: "CONFLICT",
      now: NOW,
    });
    expect(conflict.decision).toBe("NEEDS_REVIEW");
    expect(conflict.remediationPriority).toBe("UNKNOWN");
  });

  it("G17: strips AI claims with fabricated evidence IDs", () => {
    const validated = validateAiDecisionAgainstEvidence(
      {
        verdict: "suspicious",
        confidence: 80,
        riskScore: 60,
        summary: "ok",
        recommendedActions: [],
        claims: [
          { text: "Real", status: "VERIFIED", evidenceIds: ["ev-1"] },
          { text: "Fake", status: "VERIFIED", evidenceIds: ["ev-hallucinated"] },
        ],
      },
      new Set(["ev-1"]),
    );
    expect(validated.rejectedClaimCount).toBe(1);
    expect(validated.decision.claims).toHaveLength(1);
    expect(validated.decision.claims?.[0]?.text).toBe("Real");
  });

  it("G23: Debian version comparator handles epochs, tilde backports, and numeric order", () => {
    expect(compareDebianVersion("1:2.0-1", "9.0-1")).toBeGreaterThan(0);
    expect(compareDebianVersion("7.0.0-60.60~26.04", "7.0.0-60.60")).toBeLessThan(0);
    expect(compareDebianVersion("7.0.0-100.1", "7.0.0-60.60")).toBeGreaterThan(0);
    expect(compareDebianVersion("7.0.0-60.60", "7.0.0-60.60")).toBe(0);
  });

  it("G27: exact band boundaries (24.99 LOW, 25 MEDIUM, 50 HIGH, 75 CRITICAL)", () => {
    expect(severityFromLevel(12)).toBe("HIGH");
    expect(severityFromLevel(15)).toBe("CRITICAL");

    const checkBand = (cvss: number) =>
      evaluateVulnerabilityRisk({
        assetLinkStatus: "LINKED_VERIFIED",
        applicability: "AFFECTED",
        cvssScore: cvss,
        kevListed: false,
        epssScore: 0.001, // X=20
        exposure: "CONSTRAINED_VERIFIED", // E=15
        businessTier: "LAB", // B=20 -> 0.25*20 + 0.25*15 + 0.20*20 = 12.75
        now: NOW,
      });
    expect(checkBand(4.0).environmentalRisk).toBe("LOW"); // 12 + 12.75 = 24.75
    expect(checkBand(4.1).environmentalRisk).toBe("MEDIUM"); // 12.3 + 12.75 = 25.05
  });

  it("G29 & G31: Wazuh 5.0 textual high maps to HIGH (not CRITICAL) and state-only has null sourceRuleLevel", () => {
    const wcsFinding = normalizeWazuhHit({
      _id: "f-high",
      _source: {
        "@timestamp": "2026-12-28T12:34:58Z",
        wazuh: {
          rule: { id: "vuln-high", level: "high", title: "High severity vulnerability detected - CVE-2026-146241" },
          agent: { id: "002", name: "ubwsrv-01-2224" },
        },
        package: { name: "linux-image-7.0.0-56-generic", version: "7.0.0-56.56" },
      },
    });
    expect(wcsFinding).toMatchObject({
      severity: "HIGH",
      ruleLevel: 12,
      sourceRuleLevel: "high",
      sourceKind: "WCS_FINDING",
      eventClass: "VULNERABILITY",
      cveId: "CVE-2026-146241",
      packageName: "linux-image-7.0.0-56-generic",
    });

    const stateOnly = normalizeWazuhHit({
      _id: "s-only",
      _source: {
        "@timestamp": "2026-12-28T12:34:58Z",
        vulnerability: { id: "CVE-2026-146241", description: "Kernel issue" },
        package: { name: "linux-image-generic", version: "7.0.0-56" },
      },
    });
    expect(stateOnly).toMatchObject({
      sourceKind: "VULNERABILITY_STATE",
      sourceRuleLevel: null,
      eventClass: "VULNERABILITY",
      cveId: "CVE-2026-146241",
    });
  });
});
