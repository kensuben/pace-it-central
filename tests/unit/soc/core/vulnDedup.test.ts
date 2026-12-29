import { describe, expect, it } from "vitest";

import type { NormalizedAlert } from "@/server/soc/alertSources/types";
import {
  buildRecommendedPackageCommand,
  buildVulnExactDedupKey,
  buildVulnRemediationCaseTitle,
  buildVulnRemediationKey,
  dedupeNormalizedAlertsInBatch,
  groupVulnerabilitiesByPackage,
  isInactiveKernelPackage,
  mergeGroupedVulnBuckets,
  mergeVulnCaseRollup,
  normalizePackageFamily,
} from "@/server/soc/vulnDedup";

const baseAlert = (patch: Partial<NormalizedAlert> = {}): NormalizedAlert => ({
  externalId: "ext-1",
  occurredAt: new Date("2026-12-29T08:00:00Z"),
  ruleId: "23505",
  ruleLevel: 12,
  ruleDescription: "CVE-2026-139121 affects linux-image-6.8.0-163-generic",
  ruleGroups: ["vulnerability-detector"],
  mitreIds: [],
  agentId: "001",
  agentName: "ubllmsrv-01",
  agentIp: "192.168.1.50",
  srcIp: null,
  dstIp: null,
  filePath: null,
  severity: "HIGH",
  eventClass: "VULNERABILITY",
  cveId: "CVE-2026-139121",
  packageName: "linux-image-6.8.0-163-generic",
  packageVersion: "6.8.0-163.163",
  rawJson: {},
  ...patch,
});

describe("vulnDedup", () => {
  it("normalizes Debian and RPM kernel sub-packages into linux-kernel family", () => {
    expect(normalizePackageFamily("linux-image-6.8.0-163-generic", "6.8.0-163.163")).toEqual({
      family: "linux-kernel",
      isKernel: true,
      kernelRelease: "6.8.0-163-generic",
    });
    expect(normalizePackageFamily("linux-modules-extra-6.8.0-163-generic:amd64", "6.8.0-163.163")).toEqual({
      family: "linux-kernel",
      isKernel: true,
      kernelRelease: "6.8.0-163-generic",
    });
    expect(normalizePackageFamily("linux-image-generic", "6.8.0-163-generic")).toEqual({
      family: "linux-kernel",
      isKernel: true,
      kernelRelease: "6.8.0-163-generic",
    });
    expect(normalizePackageFamily("kernel-core.x86_64", "5.14.0-427")).toEqual({
      family: "linux-kernel",
      isKernel: true,
      kernelRelease: "5.14.0-427",
    });
    expect(normalizePackageFamily("openssl:amd64", "3.0.13-0ubuntu3")).toEqual({
      family: "openssl",
      isKernel: false,
      kernelRelease: null,
    });
    expect(normalizePackageFamily(null)).toEqual({
      family: "unknown",
      isKernel: false,
      kernelRelease: null,
    });
  });

  it("detects inactive kernel packages against running kernel release", () => {
    expect(isInactiveKernelPackage("linux-image-6.8.0-150-generic", "6.8.0-163-generic")).toBe(true);
    expect(isInactiveKernelPackage("linux-image-6.8.0-163-generic", "6.8.0-163-generic")).toBe(false);
    expect(isInactiveKernelPackage("linux-image-6.8.0-150-generic", null)).toBe(false);
    expect(isInactiveKernelPackage("openssl", "6.8.0-163-generic")).toBe(false);
  });

  it("builds deterministic exact dedup keys and remediation keys", () => {
    const k1 = buildVulnExactDedupKey({
      agentId: "001",
      packageName: "openssl:amd64",
      packageVersion: "3.0.13",
      cveId: "cve-2026-0001",
    });
    const k2 = buildVulnExactDedupKey({
      agentId: "001",
      packageName: "openssl",
      packageVersion: "3.0.13",
      cveId: "CVE-2026-0001",
    });
    expect(k1).toMatch(/^cve:[0-9a-f]{32}$/);
    expect(k1).toBe(k2);
    expect(buildVulnExactDedupKey({ agentId: "001", packageName: "openssl", cveId: null })).toBeNull();

    expect(
      buildVulnRemediationKey({ agentId: "001", eventClass: "SECURITY_EVENT", cveId: null, packageName: "sshd" }),
    ).toBeNull();
    expect(
      buildVulnRemediationKey({
        agentId: "001",
        eventClass: "VULNERABILITY",
        packageName: "linux-modules-6.8.0-163-generic",
      }),
    ).toBe("vuln:001:linux-kernel:6.8.0-163-generic");
    expect(
      buildVulnRemediationKey({
        agentId: "001",
        eventClass: "VULNERABILITY",
        packageName: "openssl",
        cveId: "CVE-2026-0001",
      }),
    ).toBe("vuln:001:openssl");
    expect(
      buildVulnRemediationKey({
        agentId: "001",
        eventClass: "VULNERABILITY",
        cveId: "CVE-2026-0001",
      }),
    ).toBe("vuln:001:cve:CVE-2026-0001");
  });

  it("builds concise remediation titles and recommended commands", () => {
    expect(
      buildRecommendedPackageCommand({
        packageName: "linux-image-6.8.0-150-generic",
        isKernel: true,
        kernelRelease: "6.8.0-150-generic",
        inactiveKernel: true,
      }),
    ).toContain("apt purge");
    expect(
      buildRecommendedPackageCommand({ packageName: "linux-image-6.8.0-163-generic", isKernel: true }),
    ).toContain("linux-image-generic");
    expect(buildRecommendedPackageCommand({ packageName: "openssl:amd64", isKernel: false })).toBe(
      "sudo apt update && sudo apt install --only-upgrade openssl",
    );
    expect(buildRecommendedPackageCommand({ packageName: null, isKernel: false })).toBeNull();

    expect(
      buildVulnRemediationCaseTitle({
        packageName: "linux-image-6.8.0-150-generic",
        agentName: "ubllmsrv-01",
        cveCount: 42,
        inactiveKernel: true,
      }),
    ).toBe("[Inactive Kernel] Cleanup linux-kernel (6.8.0-150-generic) on ubllmsrv-01 (42 CVEs)");
    expect(
      buildVulnRemediationCaseTitle({
        packageName: "openssl",
        packageVersion: "3.0.13",
        agentName: "web01",
        cveId: "CVE-2026-1000",
      }),
    ).toBe("Patch openssl 3.0.13 on web01 (CVE-2026-1000)");
    expect(buildVulnRemediationCaseTitle({ agentName: "web01", cveId: "CVE-2026-1000" })).toBe(
      "Vulnerability CVE-2026-1000 on web01",
    );
  });

  it("dedupes exact duplicate CVE alerts in a batch while preserving non-CVE alerts", () => {
    const a1 = baseAlert({ externalId: "1", ruleLevel: 10 });
    const a2 = baseAlert({ externalId: "2", ruleLevel: 12 });
    const a3 = baseAlert({ externalId: "3", cveId: "CVE-2026-999999" });
    const sec = baseAlert({ externalId: "4", eventClass: "SECURITY_EVENT", cveId: null });

    const result = dedupeNormalizedAlertsInBatch([a1, a2, a3, sec]);
    expect(result.droppedCount).toBe(1);
    expect(result.unique).toHaveLength(3);
    expect(result.unique[0]?.externalId).toBe("2");
  });

  it("merges vulnerability case rollups and detects severity/KEV escalations", () => {
    const first = mergeVulnCaseRollup(null, {
      cveId: "CVE-2026-1001",
      packageName: "linux-image-6.8.0-163-generic",
      packageVersion: "6.8.0-163.163",
      severity: "HIGH",
      cvssScore: 7.5,
      kevListed: false,
    });
    expect(first.isNewCve).toBe(true);
    expect(first.severityEscalated).toBe(false);
    expect(first.newKevDetected).toBe(false);
    expect(first.rollup.totalCveCount).toBe(1);

    const dup = mergeVulnCaseRollup(first.rollup, {
      cveId: "CVE-2026-1001",
      packageName: "linux-image-6.8.0-163-generic",
      severity: "HIGH",
      cvssScore: 7.5,
      kevListed: false,
    });
    expect(dup.isNewCve).toBe(false);
    expect(dup.rollup.totalCveCount).toBe(1);

    const escalated = mergeVulnCaseRollup(first.rollup, {
      cveId: "CVE-2026-1002",
      packageName: "linux-modules-6.8.0-163-generic",
      severity: "CRITICAL",
      cvssScore: 9.8,
      kevListed: true,
    });
    expect(escalated.isNewCve).toBe(true);
    expect(escalated.severityEscalated).toBe(true);
    expect(escalated.newKevDetected).toBe(true);
    expect(escalated.rollup.totalCveCount).toBe(2);
    expect(escalated.rollup.maxCvss).toBe(9.8);
    expect(escalated.rollup.packageNames).toEqual([
      "linux-image-6.8.0-163-generic",
      "linux-modules-6.8.0-163-generic",
    ]);
  });

  it("merges OpenSearch composite buckets and groups flat vulnerabilities", () => {
    const running = new Map([["001", "6.8.0-163-generic"]]);
    const groups = mergeGroupedVulnBuckets(
      [
        {
          agentId: "001",
          agentName: "ubllmsrv-01",
          packageName: "linux-image-6.8.0-163-generic",
          packageVersion: "6.8.0-163.163",
          docCount: 100,
          maxScore: 9.8,
          bySeverity: { Critical: 100 },
          sampleCves: ["CVE-2026-1"],
          latestDetectedAt: "2026-12-29T08:04:44Z",
        },
        {
          agentId: "001",
          agentName: "ubllmsrv-01",
          packageName: "linux-modules-6.8.0-163-generic",
          packageVersion: "6.8.0-163.163",
          docCount: 50,
          maxScore: 8.8,
          bySeverity: { High: 50 },
          sampleCves: ["CVE-2026-2"],
          latestDetectedAt: "2026-12-29T08:05:00Z",
        },
        {
          agentId: "001",
          agentName: "ubllmsrv-01",
          packageName: "linux-image-6.8.0-150-generic",
          packageVersion: "6.8.0-150.150",
          docCount: 200,
          maxScore: 9.8,
          bySeverity: { Critical: 200 },
          sampleCves: ["CVE-2026-3"],
          latestDetectedAt: "2026-12-28T01:00:00Z",
        },
      ],
      running,
    );

    expect(groups).toHaveLength(2);
    // Active running kernel sorts above inactive kernel
    expect(groups[0]).toMatchObject({
      packageFamily: "linux-kernel",
      kernelRelease: "6.8.0-163-generic",
      inactiveKernel: false,
      cveCount: 150,
      maxScore: 9.8,
    });
    expect(groups[0]?.packageNames).toHaveLength(2);
    expect(groups[1]).toMatchObject({
      packageFamily: "linux-kernel",
      kernelRelease: "6.8.0-150-generic",
      inactiveKernel: true,
      cveCount: 200,
    });

    const flatGroups = groupVulnerabilitiesByPackage(
      [
        {
          cve: "CVE-2026-1",
          severity: "Critical",
          score: 9.8,
          description: null,
          packageName: "openssl",
          packageVersion: "3.0.13",
          agentId: "001",
          agentName: "web01",
          detectedAt: "2026-12-29T08:00:00Z",
          reference: null,
        },
        {
          cve: "CVE-2026-1",
          severity: "Critical",
          score: 9.8,
          description: null,
          packageName: "openssl",
          packageVersion: "3.0.13",
          agentId: "001",
          agentName: "web01",
          detectedAt: "2026-12-29T08:00:00Z",
          reference: null,
        },
      ],
      running,
    );
    expect(flatGroups).toHaveLength(1);
    expect(flatGroups[0]?.cveCount).toBe(1);
  });
});
