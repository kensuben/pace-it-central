import { createHash } from "node:crypto";

import type { NormalizedAlert } from "./alertSources/types";

export const SEVERITY_ORDER: Record<string, number> = {
  unknown: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const MAX_ROLLUP_CVES = 200;
const MAX_ROLLUP_PACKAGES = 50;
const MAX_ROLLUP_VERSIONS = 20;

export interface PackageFamilyInfo {
  family: string;
  isKernel: boolean;
  kernelRelease: string | null;
}

const DEBIAN_KERNEL_PREFIXES = [
  "linux-modules-extra-",
  "linux-image-unsigned-",
  "linux-image-",
  "linux-modules-",
  "linux-headers-",
  "linux-cloud-tools-",
  "linux-tools-",
  "linux-buildinfo-",
];

const RPM_KERNEL_PACKAGES = new Set([
  "kernel",
  "kernel-core",
  "kernel-modules",
  "kernel-modules-core",
  "kernel-modules-extra",
  "kernel-devel",
  "kernel-headers",
  "kernel-tools",
  "kernel-tools-libs",
]);

function stripArchSuffix(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/:(amd64|arm64|armhf|i386|all)$/i, "")
    .replace(/\.(x86_64|aarch64|noarch|i686)$/i, "");
}

function normalizeKernelRelease(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/^v(?=\d)/, "");
  return cleaned || null;
}

function extractKernelReleaseFromVersion(version: string | null | undefined): string | null {
  if (!version) return null;
  const match = /\b(\d+\.\d+\.\d+-\d+(?:-[a-z0-9]+)?)\b/i.exec(version);
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * Normalizes Linux kernel sub-packages (image, modules, headers, tools) into a
 * single `linux-kernel` remediation family while keeping normal packages intact.
 */
export function normalizePackageFamily(
  packageName: string | null | undefined,
  packageVersion?: string | null,
): PackageFamilyInfo {
  if (!packageName || !packageName.trim()) {
    return { family: "unknown", isKernel: false, kernelRelease: null };
  }
  const cleaned = stripArchSuffix(packageName);

  for (const prefix of DEBIAN_KERNEL_PREFIXES) {
    if (cleaned.startsWith(prefix)) {
      const remainder = cleaned.slice(prefix.length);
      if (/^\d+\.\d+\.\d+/.test(remainder)) {
        return {
          family: "linux-kernel",
          isKernel: true,
          kernelRelease: normalizeKernelRelease(remainder),
        };
      }
      if (remainder === "generic" || remainder === "virtual" || remainder === "aws" || remainder === "gcp" || remainder === "azure") {
        return {
          family: "linux-kernel",
          isKernel: true,
          kernelRelease: extractKernelReleaseFromVersion(packageVersion),
        };
      }
    }
  }

  if (cleaned === "linux-generic" || cleaned === "linux-virtual" || RPM_KERNEL_PACKAGES.has(cleaned)) {
    return {
      family: "linux-kernel",
      isKernel: true,
      kernelRelease: extractKernelReleaseFromVersion(packageVersion),
    };
  }

  return { family: cleaned, isKernel: false, kernelRelease: null };
}

/**
 * Returns true only when we know both the package's kernel release and the
 * host's currently running kernel release (`uname -r`) and they differ.
 */
export function isInactiveKernelPackage(
  packageName: string | null | undefined,
  runningKernelRelease: string | null | undefined,
  packageVersion?: string | null,
): boolean {
  const running = normalizeKernelRelease(runningKernelRelease);
  if (!running) return false;
  const info = normalizePackageFamily(packageName, packageVersion);
  if (!info.isKernel || !info.kernelRelease) return false;
  return info.kernelRelease !== running;
}

function normalizeHostKey(agentId?: string | null, agentName?: string | null, srcIp?: string | null): string {
  const raw = agentId?.trim() || agentName?.trim() || srcIp?.trim() || "global";
  return raw.toLowerCase();
}

/** Layer 1: Exact deduplication fingerprint per (host, package, version, CVE). */
export function buildVulnExactDedupKey(input: {
  agentId?: string | null;
  agentName?: string | null;
  packageName?: string | null;
  packageVersion?: string | null;
  cveId?: string | null;
}): string | null {
  const cve = input.cveId?.trim().toUpperCase();
  if (!cve) return null;
  const host = normalizeHostKey(input.agentId, input.agentName);
  const pkg = stripArchSuffix(input.packageName ?? "unknown");
  const ver = (input.packageVersion ?? "unknown").trim().toLowerCase();
  const digest = createHash("sha256").update(`${host}|${pkg}|${ver}|${cve}`).digest("hex").slice(0, 32);
  return `cve:${digest}`;
}

/** Layer 2: Remediation-unit coalescing key (one open case per host + package family). */
export function buildVulnRemediationKey(input: {
  agentId?: string | null;
  agentName?: string | null;
  packageName?: string | null;
  packageVersion?: string | null;
  cveId?: string | null;
  eventClass?: string | null;
}): string | null {
  const cve = input.cveId?.trim().toUpperCase() || null;
  const isVuln = input.eventClass === "VULNERABILITY" || cve !== null;
  if (!isVuln) return null;

  const host = normalizeHostKey(input.agentId, input.agentName);
  if (input.packageName?.trim()) {
    const info = normalizePackageFamily(input.packageName, input.packageVersion);
    if (info.isKernel && info.kernelRelease) {
      return `vuln:${host}:${info.family}:${info.kernelRelease}`;
    }
    return `vuln:${host}:${info.family}`;
  }
  if (cve) return `vuln:${host}:cve:${cve}`;
  return `vuln:${host}:unknown`;
}

export function buildRecommendedPackageCommand(input: {
  packageName?: string | null;
  isKernel: boolean;
  kernelRelease?: string | null;
  inactiveKernel?: boolean;
}): string | null {
  if (input.inactiveKernel) {
    return input.kernelRelease
      ? `sudo apt purge 'linux-*-${input.kernelRelease}*' && sudo apt autoremove --purge`
      : "sudo apt autoremove --purge";
  }
  if (input.isKernel) {
    return "sudo apt update && sudo apt upgrade linux-image-generic && sudo reboot";
  }
  const cleanPkg = input.packageName ? stripArchSuffix(input.packageName) : "";
  if (!cleanPkg || cleanPkg === "unknown") return null;
  return `sudo apt update && sudo apt install --only-upgrade ${cleanPkg}`;
}

export function buildVulnRemediationCaseTitle(input: {
  packageName?: string | null;
  packageVersion?: string | null;
  agentName?: string | null;
  srcIp?: string | null;
  cveId?: string | null;
  cveCount?: number;
  inactiveKernel?: boolean;
}): string {
  const host = input.agentName?.trim() || input.srcIp?.trim() || "unknown host";
  const count = Math.max(1, input.cveCount ?? 1);
  const cveLabel = count > 1 ? `(${count} CVEs)` : input.cveId ? `(${input.cveId})` : "(1 CVE)";

  if (input.packageName?.trim()) {
    const info = normalizePackageFamily(input.packageName, input.packageVersion);
    const label = info.isKernel && info.kernelRelease
      ? `${info.family} (${info.kernelRelease})`
      : input.packageVersion?.trim()
        ? `${info.family} ${input.packageVersion.trim()}`
        : info.family;
    const prefix = input.inactiveKernel ? "[Inactive Kernel] Cleanup" : "Patch";
    return `${prefix} ${label} on ${host} ${cveLabel}`.slice(0, 200);
  }
  if (input.cveId) {
    return `Vulnerability ${input.cveId} on ${host}`.slice(0, 200);
  }
  return `Vulnerability findings on ${host} ${cveLabel}`.slice(0, 200);
}

/** Collapses exact duplicate CVE alerts inside one polling batch, keeping highest level / latest time. */
export function dedupeNormalizedAlertsInBatch(alerts: NormalizedAlert[]): {
  unique: NormalizedAlert[];
  droppedCount: number;
} {
  const unique: NormalizedAlert[] = [];
  const byKey = new Map<string, number>();
  let droppedCount = 0;

  for (const alert of alerts) {
    const key = buildVulnExactDedupKey({
      agentId: alert.agentId,
      agentName: alert.agentName,
      packageName: alert.packageName,
      packageVersion: alert.packageVersion,
      cveId: alert.cveId,
    });
    if (!key) {
      unique.push(alert);
      continue;
    }
    const existingIdx = byKey.get(key);
    if (existingIdx === undefined) {
      byKey.set(key, unique.length);
      unique.push(alert);
      continue;
    }
    droppedCount += 1;
    const existing = unique[existingIdx]!;
    if (
      alert.ruleLevel > existing.ruleLevel ||
      (alert.ruleLevel === existing.ruleLevel && alert.occurredAt.getTime() > existing.occurredAt.getTime())
    ) {
      unique[existingIdx] = alert;
    }
  }

  return { unique, droppedCount };
}

export interface VulnCaseRollup {
  packageFamily: string;
  packageNames: string[];
  packageVersions: string[];
  isKernel: boolean;
  kernelRelease: string | null;
  inactiveKernel: boolean;
  cveIds: string[];
  totalCveCount: number;
  bySeverity: Record<string, number>;
  maxCvss: number | null;
  kevCveIds: string[];
  recommendedAction: string | null;
}

export interface MergeVulnRollupInput {
  cveId?: string | null;
  packageName?: string | null;
  packageVersion?: string | null;
  severity: string;
  cvssScore?: number | null;
  kevListed?: boolean;
  inactiveKernel?: boolean;
}

function appendUniqueCapped(list: string[], value: string | null | undefined, cap: number): { list: string[]; added: boolean } {
  const normalized = value?.trim();
  if (!normalized) return { list, added: false };
  if (list.includes(normalized)) return { list, added: false };
  if (list.length >= cap) return { list, added: true };
  return { list: [...list, normalized], added: true };
}

function highestSeverityOfMap(bySeverity: Record<string, number>): number {
  let max = 0;
  for (const [sev, count] of Object.entries(bySeverity)) {
    if (count > 0) {
      max = Math.max(max, SEVERITY_ORDER[sev.toLowerCase()] ?? 0);
    }
  }
  return max;
}

export function mergeVulnCaseRollup(
  existing: VulnCaseRollup | null | undefined,
  incoming: MergeVulnRollupInput,
): {
  rollup: VulnCaseRollup;
  isNewCve: boolean;
  severityEscalated: boolean;
  newKevDetected: boolean;
} {
  const pkgInfo = normalizePackageFamily(incoming.packageName, incoming.packageVersion);
  const sevKey = incoming.severity.trim().toUpperCase() || "UNKNOWN";
  const cve = incoming.cveId?.trim().toUpperCase() || null;

  const base: VulnCaseRollup = existing
    ? {
        ...existing,
        packageNames: [...existing.packageNames],
        packageVersions: [...existing.packageVersions],
        cveIds: [...existing.cveIds],
        bySeverity: { ...existing.bySeverity },
        kevCveIds: [...existing.kevCveIds],
      }
    : {
        packageFamily: pkgInfo.family,
        packageNames: [],
        packageVersions: [],
        isKernel: pkgInfo.isKernel,
        kernelRelease: pkgInfo.kernelRelease,
        inactiveKernel: Boolean(incoming.inactiveKernel),
        cveIds: [],
        totalCveCount: 0,
        bySeverity: {},
        maxCvss: null,
        kevCveIds: [],
        recommendedAction: null,
      };

  const prevMaxSev = highestSeverityOfMap(base.bySeverity);
  const pkgRes = appendUniqueCapped(base.packageNames, incoming.packageName, MAX_ROLLUP_PACKAGES);
  base.packageNames = pkgRes.list;

  const verRes = appendUniqueCapped(base.packageVersions, incoming.packageVersion, MAX_ROLLUP_VERSIONS);
  base.packageVersions = verRes.list;

  base.isKernel = base.isKernel || pkgInfo.isKernel;
  base.kernelRelease = base.kernelRelease ?? pkgInfo.kernelRelease;
  base.inactiveKernel = base.inactiveKernel || Boolean(incoming.inactiveKernel);

  let isNewCve = false;
  if (cve) {
    const cveRes = appendUniqueCapped(base.cveIds, cve, MAX_ROLLUP_CVES);
    base.cveIds = cveRes.list;
    isNewCve = cveRes.added;
    if (isNewCve) {
      base.totalCveCount += 1;
      base.bySeverity[sevKey] = (base.bySeverity[sevKey] ?? 0) + 1;
    }
  } else {
    isNewCve = true;
    base.totalCveCount += 1;
    base.bySeverity[sevKey] = (base.bySeverity[sevKey] ?? 0) + 1;
  }

  if (typeof incoming.cvssScore === "number" && Number.isFinite(incoming.cvssScore)) {
    base.maxCvss = base.maxCvss === null ? incoming.cvssScore : Math.max(base.maxCvss, incoming.cvssScore);
  }

  let newKevDetected = false;
  if (incoming.kevListed && cve) {
    const kevRes = appendUniqueCapped(base.kevCveIds, cve, MAX_ROLLUP_CVES);
    base.kevCveIds = kevRes.list;
    newKevDetected = kevRes.added;
  }

  const nextMaxSev = highestSeverityOfMap(base.bySeverity);
  const severityEscalated = existing !== null && existing !== undefined && nextMaxSev > prevMaxSev;

  base.recommendedAction = buildRecommendedPackageCommand({
    packageName: base.packageNames[0] ?? incoming.packageName,
    isKernel: base.isKernel,
    kernelRelease: base.kernelRelease,
    inactiveKernel: base.inactiveKernel,
  });

  return { rollup: base, isNewCve, severityEscalated, newKevDetected };
}

export interface GroupableVulnerability {
  cve: string;
  severity: string;
  score: number | null;
  description: string | null;
  packageName: string | null;
  packageVersion: string | null;
  agentId: string | null;
  agentName: string | null;
  detectedAt: string | null;
  reference: string | null;
}

export interface VulnerabilityPackageGroup {
  key: string;
  packageFamily: string;
  packageNames: string[];
  packageVersion: string | null;
  isKernel: boolean;
  kernelRelease: string | null;
  runningKernel: string | null;
  inactiveKernel: boolean;
  agentId: string | null;
  agentName: string | null;
  highestSeverity: string;
  maxScore: number | null;
  cveCount: number;
  bySeverity: Record<string, number>;
  sampleCves: string[];
  latestDetectedAt: string | null;
  recommendedAction: string | null;
}

function capitalizeSeverity(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === "critical") return "Critical";
  if (lower === "high") return "High";
  if (lower === "medium") return "Medium";
  if (lower === "low") return "Low";
  return "Unknown";
}

function pickHigherSeverity(a: string, b: string): string {
  const rankA = SEVERITY_ORDER[a.toLowerCase()] ?? 0;
  const rankB = SEVERITY_ORDER[b.toLowerCase()] ?? 0;
  return rankB > rankA ? capitalizeSeverity(b) : capitalizeSeverity(a);
}

function sortGroups(groups: VulnerabilityPackageGroup[]): VulnerabilityPackageGroup[] {
  return groups.sort((a, b) => {
    if (a.inactiveKernel !== b.inactiveKernel) return a.inactiveKernel ? 1 : -1;
    const sevDiff = (SEVERITY_ORDER[b.highestSeverity.toLowerCase()] ?? 0) - (SEVERITY_ORDER[a.highestSeverity.toLowerCase()] ?? 0);
    if (sevDiff !== 0) return sevDiff;
    const scoreDiff = (b.maxScore ?? -1) - (a.maxScore ?? -1);
    if (scoreDiff !== 0) return scoreDiff;
    return b.cveCount - a.cveCount;
  });
}

export interface RawCompositeVulnBucket {
  agentId: string | null;
  agentName: string | null;
  packageName: string | null;
  packageVersion: string | null;
  docCount: number;
  maxScore: number | null;
  bySeverity: Record<string, number>;
  sampleCves: string[];
  latestDetectedAt: string | null;
}

/** Merges OpenSearch composite buckets into remediation-unit package groups (collapsing kernel sub-packages). */
export function mergeGroupedVulnBuckets(
  buckets: RawCompositeVulnBucket[],
  runningKernelsByAgent: ReadonlyMap<string, string> = new Map(),
): VulnerabilityPackageGroup[] {
  const map = new Map<string, VulnerabilityPackageGroup>();

  for (const bucket of buckets) {
    const info = normalizePackageFamily(bucket.packageName, bucket.packageVersion);
    const hostKey = normalizeHostKey(bucket.agentId, bucket.agentName);
    const key = info.isKernel && info.kernelRelease
      ? `${hostKey}:${info.family}:${info.kernelRelease}`
      : `${hostKey}:${info.family}`;
    const runningKernel =
      (bucket.agentId ? runningKernelsByAgent.get(bucket.agentId) : undefined) ??
      (bucket.agentName ? runningKernelsByAgent.get(bucket.agentName.toLowerCase()) : undefined) ??
      null;
    const inactiveKernel = isInactiveKernelPackage(bucket.packageName, runningKernel, bucket.packageVersion);

    let group = map.get(key);
    if (!group) {
      group = {
        key,
        packageFamily: info.family,
        packageNames: [],
        packageVersion: bucket.packageVersion,
        isKernel: info.isKernel,
        kernelRelease: info.kernelRelease,
        runningKernel,
        inactiveKernel,
        agentId: bucket.agentId,
        agentName: bucket.agentName,
        highestSeverity: "Unknown",
        maxScore: null,
        cveCount: 0,
        bySeverity: {},
        sampleCves: [],
        latestDetectedAt: null,
        recommendedAction: null,
      };
      map.set(key, group);
    }

    if (bucket.packageName && !group.packageNames.includes(bucket.packageName)) {
      group.packageNames.push(bucket.packageName);
    }
    if (!group.packageVersion && bucket.packageVersion) group.packageVersion = bucket.packageVersion;
    if (!group.agentName && bucket.agentName) group.agentName = bucket.agentName;
    if (!group.runningKernel && runningKernel) group.runningKernel = runningKernel;
    group.inactiveKernel = group.inactiveKernel || inactiveKernel;
    group.cveCount += bucket.docCount;

    if (bucket.maxScore !== null && (group.maxScore === null || bucket.maxScore > group.maxScore)) {
      group.maxScore = bucket.maxScore;
    }
    for (const [sev, count] of Object.entries(bucket.bySeverity)) {
      if (count <= 0) continue;
      const cap = capitalizeSeverity(sev);
      group.bySeverity[cap] = (group.bySeverity[cap] ?? 0) + count;
      group.highestSeverity = pickHigherSeverity(group.highestSeverity, cap);
    }
    for (const cve of bucket.sampleCves) {
      if (cve && !group.sampleCves.includes(cve) && group.sampleCves.length < 5) {
        group.sampleCves.push(cve);
      }
    }
    if (
      bucket.latestDetectedAt &&
      (!group.latestDetectedAt || bucket.latestDetectedAt > group.latestDetectedAt)
    ) {
      group.latestDetectedAt = bucket.latestDetectedAt;
    }
    group.recommendedAction = buildRecommendedPackageCommand({
      packageName: group.packageNames[0] ?? bucket.packageName,
      isKernel: group.isKernel,
      kernelRelease: group.kernelRelease,
      inactiveKernel: group.inactiveKernel,
    });
  }

  return sortGroups([...map.values()]);
}

/** Groups flat vulnerability records (Manager API / fallback path) by host + remediation package family. */
export function groupVulnerabilitiesByPackage(
  items: GroupableVulnerability[],
  runningKernelsByAgent: ReadonlyMap<string, string> = new Map(),
): VulnerabilityPackageGroup[] {
  const bucketMap = new Map<string, RawCompositeVulnBucket & { cveSet: Set<string> }>();

  for (const item of items) {
    const hostKey = normalizeHostKey(item.agentId, item.agentName);
    const pkgKey = `${hostKey}|${item.packageName ?? "unknown"}|${item.packageVersion ?? "unknown"}`;
    let bucket = bucketMap.get(pkgKey);
    if (!bucket) {
      bucket = {
        agentId: item.agentId,
        agentName: item.agentName,
        packageName: item.packageName,
        packageVersion: item.packageVersion,
        docCount: 0,
        maxScore: null,
        bySeverity: {},
        sampleCves: [],
        latestDetectedAt: null,
        cveSet: new Set<string>(),
      };
      bucketMap.set(pkgKey, bucket);
    }

    const cve = item.cve?.trim().toUpperCase();
    if (cve && bucket.cveSet.has(cve)) continue;
    if (cve) bucket.cveSet.add(cve);

    bucket.docCount += 1;
    if (item.score !== null && (bucket.maxScore === null || item.score > bucket.maxScore)) {
      bucket.maxScore = item.score;
    }
    const sev = capitalizeSeverity(item.severity);
    bucket.bySeverity[sev] = (bucket.bySeverity[sev] ?? 0) + 1;
    if (cve && bucket.sampleCves.length < 5) bucket.sampleCves.push(cve);
    if (item.detectedAt && (!bucket.latestDetectedAt || item.detectedAt > bucket.latestDetectedAt)) {
      bucket.latestDetectedAt = item.detectedAt;
    }
  }

  return mergeGroupedVulnBuckets([...bucketMap.values()], runningKernelsByAgent);
}
