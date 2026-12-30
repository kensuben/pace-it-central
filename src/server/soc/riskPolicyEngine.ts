export const POLICY_VERSION = "v2.0";

export type EventClass =
  | "VULNERABILITY"
  | "SECURITY_EVENT"
  | "INCIDENT"
  | "CONFIGURATION"
  | "HEALTH"
  | "UNKNOWN";

export type SourceRuleLevel = "informational" | "low" | "medium" | "high" | "critical" | null;

export type AssetLinkStatus =
  | "LINKED_VERIFIED"
  | "CANDIDATE"
  | "AMBIGUOUS"
  | "UNLINKED"
  | "STALE";

export type AssetLinkReason =
  | "VERIFIED_DEVICE_LINK"
  | "WEAK_MATCH_UNCONFIRMED"
  | "MISSING_AGENT_ID"
  | "NO_CMDB_MAPPING"
  | "AMBIGUOUS_CANDIDATE"
  | "IDENTITY_CONFLICT"
  | "ASSET_STALE"
  | "CMDB_UNAVAILABLE";

export type EvidenceState = "VERIFIED" | "UNKNOWN" | "INFERRED" | "CONFLICT" | "STALE";

export interface EvidenceRecord {
  id: string;
  category: string;
  key: string;
  value: unknown;
  state: EvidenceState;
  provider: string;
  ref: string;
  observedAt: string | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
}

export type ApplicabilityStatus = "AFFECTED" | "NOT_AFFECTED" | "FIXED" | "UNKNOWN" | "CONFLICT";
export type PatchStatus = "RELEASED" | "WORK_IN_PROGRESS" | "UNAVAILABLE" | "UNKNOWN";
export type ExposureLevel =
  | "INTERNET_REACHABLE"
  | "INTERNAL_REACHABLE"
  | "LOCAL_PREREQ"
  | "CONSTRAINED_VERIFIED"
  | "UNKNOWN";
export type BusinessTier = "TIER_0" | "PRODUCTION" | "STANDARD" | "LAB" | "UNKNOWN";
export type PriorityLevel = "P1" | "P2" | "P3" | "P4" | "UNKNOWN";
export type ConcretePriority = "P1" | "P2" | "P3" | "P4";
export type EnvironmentalRiskBand = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "UNKNOWN";
export type TriageDecisionV2 =
  | "AUTO_CLOSABLE"
  | "AWAITING_VENDOR_PATCH"
  | "VERIFICATION_PENDING"
  | "NEEDS_EVIDENCE"
  | "NEEDS_REVIEW"
  | "ESCALATE"
  | "REMEDIATE";

export interface RiskDimensionScore {
  low: number;
  high: number;
  state: EvidenceState;
  inferredProxy?: boolean;
  reason: string;
}

export interface RiskAssessmentV2 {
  policyVersion: typeof POLICY_VERSION;
  eventClass: EventClass;
  applicability: ApplicabilityStatus;
  patchStatus: PatchStatus;
  environmentalRisk: EnvironmentalRiskBand;
  riskLowExact: number;
  riskHighExact: number;
  riskLow: number;
  riskHigh: number;
  remediationPriority: PriorityLevel;
  investigationPriority: ConcretePriority;
  effectivePriority: ConcretePriority;
  decision: TriageDecisionV2;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  coveragePct: number;
  dimensions: {
    S: RiskDimensionScore;
    X: RiskDimensionScore;
    E: RiskDimensionScore;
    B: RiskDimensionScore;
  };
  reasonCodes: string[];
  nextActions: string[];
  readOnlyChecks: string[];
  explanationVi: string;
  reviewDueAt: string;
}

export interface VulnerabilityRiskInput {
  cveId?: string | null;
  sourceRuleLevel?: SourceRuleLevel;
  appDisplayedSeverity?: string | null;
  assetLinkStatus: AssetLinkStatus;
  applicability: ApplicabilityStatus;
  patchStatus?: PatchStatus;
  cvssScore?: number | null;
  vendorPriority?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  kevListed?: boolean | null;
  epssScore?: number | null;
  exploitAvailable?: boolean;
  activeExploitation?: boolean;
  exposure?: ExposureLevel;
  businessTier?: BusinessTier;
  moduleLoaded?: boolean | null;
  runningKernelMismatch?: boolean;
  packageName?: string | null;
  references?: string[];
  now?: Date;
}

export interface SecurityEventRiskInput {
  eventClass: Exclude<EventClass, "VULNERABILITY">;
  sourceRuleLevel?: SourceRuleLevel;
  ruleLevel?: number;
  assetLinkStatus: AssetLinkStatus;
  businessTier?: BusinessTier;
  /** Only verified evidence or a human may set this; never a model verdict. */
  credibleCompromise?: boolean;
  /** The model suspects a compromise: asks a human to confirm P1, does not set P1. */
  aiSuspectedCompromise?: boolean;
  hostileVerdict?: boolean;
  controlsEffective?: boolean;
  validatedBenign?: boolean;
  now?: Date;
}

const VENDOR_IMPACT_PROXY: Record<NonNullable<VulnerabilityRiskInput["vendorPriority"]>, number> = {
  LOW: 25,
  MEDIUM: 55,
  HIGH: 75,
  CRITICAL: 95,
};

const EXPOSURE_SCORES: Record<Exclude<ExposureLevel, "UNKNOWN">, number> = {
  INTERNET_REACHABLE: 100,
  INTERNAL_REACHABLE: 70,
  LOCAL_PREREQ: 45,
  CONSTRAINED_VERIFIED: 15,
};

const BUSINESS_SCORES: Record<Exclude<BusinessTier, "UNKNOWN">, number> = {
  TIER_0: 100,
  PRODUCTION: 80,
  STANDARD: 50,
  LAB: 20,
};

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  P1: 4,
  P2: 3,
  P3: 2,
  P4: 1,
  UNKNOWN: 0,
};

function strongerPriority(a: PriorityLevel, b: ConcretePriority): ConcretePriority {
  if (a === "UNKNOWN") return b;
  return PRIORITY_RANK[a] >= PRIORITY_RANK[b] ? (a as ConcretePriority) : b;
}

function bandForScore(score: number): Exclude<EnvironmentalRiskBand, "UNKNOWN"> {
  if (score < 25) return "LOW";
  if (score < 50) return "MEDIUM";
  if (score < 75) return "HIGH";
  return "CRITICAL";
}

function epssToScore(epss: number): number {
  if (epss >= 0.5) return 80;
  if (epss >= 0.1) return 60;
  if (epss >= 0.01) return 40;
  return 20;
}

export function computeReviewDueAt(priority: ConcretePriority, now = new Date()): Date {
  const result = new Date(now.getTime());
  if (priority === "P1") {
    result.setTime(result.getTime() + 60 * 60 * 1000);
    return result;
  }
  const businessDays = priority === "P2" ? 1 : priority === "P3" ? 3 : 5;
  let added = 0;
  while (added < businessDays) {
    result.setUTCDate(result.getUTCDate() + 1);
    const day = result.getUTCDay();
    if (day !== 0 && day !== 6) added += 1;
  }
  return result;
}

function splitDebianVersion(raw: string): { epoch: number; upstream: string; revision: string } {
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(":");
  let epoch = 0;
  let rest = trimmed;
  if (colonIdx > 0) {
    const parsedEpoch = Number.parseInt(trimmed.slice(0, colonIdx), 10);
    if (Number.isInteger(parsedEpoch) && parsedEpoch >= 0) {
      epoch = parsedEpoch;
      rest = trimmed.slice(colonIdx + 1);
    }
  }
  const dashIdx = rest.lastIndexOf("-");
  if (dashIdx >= 0) {
    return { epoch, upstream: rest.slice(0, dashIdx), revision: rest.slice(dashIdx + 1) };
  }
  return { epoch, upstream: rest, revision: "0" };
}

function charOrder(ch: string | undefined): number {
  if (ch === undefined) return 0;
  if (ch === "~") return -1;
  if (/^[A-Za-z]$/.test(ch)) return ch.charCodeAt(0);
  return ch.charCodeAt(0) + 256;
}

function compareDebianSegment(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    while ((i < a.length && !/\d/.test(a[i]!)) || (j < b.length && !/\d/.test(b[j]!))) {
      const ca = i < a.length && !/\d/.test(a[i]!) ? a[i] : undefined;
      const cb = j < b.length && !/\d/.test(b[j]!) ? b[j] : undefined;
      const oa = charOrder(ca);
      const ob = charOrder(cb);
      if (oa !== ob) return oa < ob ? -1 : 1;
      if (ca !== undefined) i += 1;
      if (cb !== undefined) j += 1;
    }
    let na = "";
    let nb = "";
    while (i < a.length && /\d/.test(a[i]!)) na += a[i++];
    while (j < b.length && /\d/.test(b[j]!)) nb += b[j++];
    const numA = na ? BigInt(na) : BigInt(0);
    const numB = nb ? BigInt(nb) : BigInt(0);
    if (numA !== numB) return numA < numB ? -1 : 1;
  }
  return 0;
}

/** Distribution-aware Debian/Ubuntu package version comparator (epoch:upstream-revision, supports ~). */
export function compareDebianVersion(a: string, b: string): number {
  const va = splitDebianVersion(a);
  const vb = splitDebianVersion(b);
  if (va.epoch !== vb.epoch) return va.epoch < vb.epoch ? -1 : 1;
  const upCmp = compareDebianSegment(va.upstream, vb.upstream);
  if (upCmp !== 0) return upCmp;
  return compareDebianSegment(va.revision, vb.revision);
}

function linuxDiagnosticChecks(cveId?: string | null, packageName?: string | null): string[] {
  const checks = [
    "uname -r",
    'dpkg-query -W "linux-image-$(uname -r)" "linux-modules-$(uname -r)"',
    "apt-cache policy linux-generic linux-image-generic",
  ];
  if (packageName && /^[a-z0-9._+-]+$/i.test(packageName)) {
    checks.push(`dpkg-query -W "${packageName}"`);
  }
  if (cveId === "CVE-2026-146241") {
    checks.push("lsmod | grep hid_logitech_hidpp", "lsusb");
  }
  return checks;
}

export function evaluateVulnerabilityRisk(input: VulnerabilityRiskInput): RiskAssessmentV2 {
  const now = input.now ?? new Date();
  const patchStatus: PatchStatus = input.patchStatus ?? "UNKNOWN";
  const reasonCodes: string[] = [];
  const nextActions: string[] = [];

  if (input.assetLinkStatus !== "LINKED_VERIFIED") {
    reasonCodes.push("ASSET_LINK_UNVERIFIED");
    nextActions.push("Verify Wazuh agent ID and link host in /soc/devices.");
  }
  if (input.applicability === "UNKNOWN") {
    reasonCodes.push("APPLICABILITY_UNKNOWN");
    nextActions.push("Match installed package revision against vendor advisory.");
  }
  if (input.applicability === "CONFLICT") {
    reasonCodes.push("APPLICABILITY_CONFLICT");
    nextActions.push("Reconcile conflicting scanner vs vendor applicability evidence.");
  }
  if (input.runningKernelMismatch) {
    reasonCodes.push("RUNNING_KERNEL_MISMATCH");
    nextActions.push("Schedule approved reboot/maintenance window to boot patched kernel.");
  }
  if (patchStatus === "WORK_IN_PROGRESS" || patchStatus === "UNAVAILABLE") {
    reasonCodes.push("PATCH_NOT_RELEASED");
    nextActions.push("Monitor vendor advisory until fixed package is officially released.");
  }
  if (input.moduleLoaded === false && input.exposure !== "CONSTRAINED_VERIFIED") {
    reasonCodes.push("MODULE_UNLOADED_NOT_PROOF");
  }

  // Dimension S — Technical Impact (30%)
  let S: RiskDimensionScore;
  if (typeof input.cvssScore === "number" && Number.isFinite(input.cvssScore)) {
    const score = Math.max(0, Math.min(100, Math.round(input.cvssScore * 100) / 10));
    S = { low: score, high: score, state: "VERIFIED", reason: `CVSS ${input.cvssScore}` };
  } else if (input.vendorPriority) {
    const proxy = VENDOR_IMPACT_PROXY[input.vendorPriority];
    S = {
      low: proxy,
      high: proxy,
      state: "INFERRED",
      inferredProxy: true,
      reason: `Vendor priority proxy (${input.vendorPriority}) — CVSS missing`,
    };
    reasonCodes.push("CVSS_MISSING_VENDOR_PROXY");
  } else {
    S = { low: 0, high: 100, state: "UNKNOWN", reason: "No trusted CVSS or vendor priority" };
    reasonCodes.push("IMPACT_UNKNOWN");
  }

  // Dimension X — Exploit Threat (25%)
  const knownSignals: number[] = [];
  if (input.activeExploitation) knownSignals.push(100);
  if (input.kevListed === true) knownSignals.push(95);
  if (input.exploitAvailable) knownSignals.push(70);
  if (typeof input.epssScore === "number" && Number.isFinite(input.epssScore)) {
    knownSignals.push(epssToScore(input.epssScore));
  }
  const threatFeedMissing =
    input.kevListed === null || input.kevListed === undefined || input.epssScore === null || input.epssScore === undefined;

  let X: RiskDimensionScore;
  if (input.activeExploitation) {
    X = { low: 100, high: 100, state: "VERIFIED", reason: "Active exploitation verified" };
  } else if (threatFeedMissing) {
    const low = knownSignals.length > 0 ? Math.max(...knownSignals) : 0;
    X = {
      low,
      high: 100,
      state: "UNKNOWN",
      reason: knownSignals.length > 0 ? "Partial threat signal (KEV/EPSS incomplete)" : "KEV/EPSS unavailable",
    };
    reasonCodes.push("THREAT_INTEL_INCOMPLETE");
  } else {
    const score = knownSignals.length > 0 ? Math.max(...knownSignals) : 20;
    X = {
      low: score,
      high: score,
      state: "VERIFIED",
      reason: input.kevListed ? "CISA KEV listed" : `KEV clear; EPSS ${input.epssScore}`,
    };
  }

  // Dimension E — Environmental Reachability (25%)
  const exposure = input.exposure ?? "UNKNOWN";
  let E: RiskDimensionScore;
  if (exposure !== "UNKNOWN") {
    const score = EXPOSURE_SCORES[exposure];
    E = { low: score, high: score, state: "VERIFIED", reason: exposure };
  } else {
    E = { low: 0, high: 100, state: "UNKNOWN", reason: "Exposure/reachability unknown" };
    reasonCodes.push("EXPOSURE_UNKNOWN");
    nextActions.push("Verify network/USB exposure and reachable prerequisites.");
  }

  // Dimension B — Business Impact (20%)
  const businessTier = input.businessTier ?? "UNKNOWN";
  let B: RiskDimensionScore;
  if (businessTier !== "UNKNOWN") {
    const score = BUSINESS_SCORES[businessTier];
    B = { low: score, high: score, state: "VERIFIED", reason: businessTier };
  } else {
    B = { low: 0, high: 100, state: "UNKNOWN", reason: "Asset business tier unknown" };
    reasonCodes.push("BUSINESS_TIER_UNKNOWN");
    nextActions.push("Confirm asset criticality and service owner in ITAM/CMDB.");
  }

  // Exact fixed-point arithmetic (scaled by 100)
  const riskLowExact = (30 * S.low + 25 * X.low + 25 * E.low + 20 * B.low) / 100;
  const riskHighExact = (30 * S.high + 25 * X.high + 25 * E.high + 20 * B.high) / 100;
  const lowBand = bandForScore(riskLowExact);
  const highBand = bandForScore(riskHighExact);
  const environmentalRisk: EnvironmentalRiskBand =
    input.applicability !== "CONFLICT" && lowBand === highBand ? lowBand : "UNKNOWN";

  // Coverage confidence (excludes inferred proxy from complete verified weight)
  let coveragePct = 0;
  if (S.state === "VERIFIED") coveragePct += 30;
  if (X.state === "VERIFIED") coveragePct += 25;
  if (E.state === "VERIFIED") coveragePct += 25;
  if (B.state === "VERIFIED") coveragePct += 20;
  const gatesVerified =
    input.assetLinkStatus === "LINKED_VERIFIED" &&
    (input.applicability === "AFFECTED" || input.applicability === "NOT_AFFECTED" || input.applicability === "FIXED") &&
    !input.runningKernelMismatch;
  const confidence: RiskAssessmentV2["confidence"] =
    gatesVerified && coveragePct >= 85 ? "HIGH" : gatesVerified && coveragePct >= 60 ? "MEDIUM" : "LOW";

  // Priority & decision gates (Section 7.2)
  const highSignal =
    input.sourceRuleLevel === "high" ||
    input.sourceRuleLevel === "critical" ||
    input.appDisplayedSeverity === "HIGH" ||
    input.appDisplayedSeverity === "CRITICAL" ||
    input.vendorPriority === "HIGH" ||
    input.vendorPriority === "CRITICAL" ||
    input.kevListed === true;

  let remediationPriority: PriorityLevel = "UNKNOWN";
  let investigationPriority: ConcretePriority = highSignal ? "P2" : "P3";
  let decision: TriageDecisionV2 = "NEEDS_EVIDENCE";

  if ((input.applicability === "NOT_AFFECTED" || input.applicability === "FIXED") && !input.runningKernelMismatch) {
    remediationPriority = "P4";
    investigationPriority = "P4";
    decision = "AUTO_CLOSABLE";
  } else if (input.runningKernelMismatch) {
    remediationPriority = input.vendorPriority === "HIGH" || input.vendorPriority === "CRITICAL" ? "P2" : "P3";
    investigationPriority = "P2";
    decision = "VERIFICATION_PENDING";
  } else if (input.applicability === "CONFLICT") {
    remediationPriority = "UNKNOWN";
    investigationPriority = "P2";
    decision = "NEEDS_REVIEW";
  } else if (
    input.activeExploitation ||
    (input.applicability === "AFFECTED" &&
      input.kevListed === true &&
      (exposure === "INTERNET_REACHABLE" || exposure === "INTERNAL_REACHABLE")) ||
    (input.applicability === "AFFECTED" &&
      (input.vendorPriority === "CRITICAL" || (input.cvssScore ?? 0) >= 9) &&
      exposure === "INTERNET_REACHABLE")
  ) {
    remediationPriority = "P1";
    investigationPriority = "P1";
    decision = input.activeExploitation ? "ESCALATE" : "REMEDIATE";
    reasonCodes.push("P1_CRITICAL_EXPOSURE_FLOOR");
  } else if (input.assetLinkStatus !== "LINKED_VERIFIED" || input.applicability === "UNKNOWN") {
    remediationPriority = "UNKNOWN";
    investigationPriority = highSignal ? "P2" : "P3";
    decision = "NEEDS_EVIDENCE";
  } else {
    // Verified AFFECTED
    const highFloor =
      environmentalRisk === "HIGH" ||
      environmentalRisk === "CRITICAL" ||
      highBand === "HIGH" ||
      highBand === "CRITICAL" ||
      input.vendorPriority === "HIGH" ||
      input.vendorPriority === "CRITICAL" ||
      input.kevListed === true;

    if (highFloor) {
      remediationPriority = "P2";
      investigationPriority = "P2";
    } else if (environmentalRisk === "MEDIUM") {
      remediationPriority = "P3";
      investigationPriority = "P3";
    } else if (environmentalRisk === "LOW" && input.vendorPriority === "LOW" && coveragePct >= 85) {
      remediationPriority = "P4";
      investigationPriority = "P4";
    } else {
      remediationPriority = "P3";
      investigationPriority = "P3";
    }
    decision = patchStatus === "WORK_IN_PROGRESS" || patchStatus === "UNAVAILABLE" ? "AWAITING_VENDOR_PATCH" : "REMEDIATE";
  }

  const effectivePriority = strongerPriority(remediationPriority, investigationPriority);
  const label = input.cveId ?? "vulnerability";
  const rangeLabel =
    environmentalRisk === "UNKNOWN"
      ? `khoảng rủi ro ${riskLowExact}–${riskHighExact} (UNKNOWN)`
      : `điểm rủi ro ${riskLowExact} (${environmentalRisk})`;

  const explanationVi =
    decision === "NEEDS_EVIDENCE"
      ? `Cần bổ sung bằng chứng cho ${label}: ${rangeLabel}, ưu tiên điều tra ${investigationPriority}. Chưa đủ dữ liệu liên kết thiết bị/package/phơi nhiễm để tự động hạ bậc hoặc reboot.`
      : decision === "AWAITING_VENDOR_PATCH"
        ? `${label} đã xác nhận ảnh hưởng (${rangeLabel}), ưu tiên ${remediationPriority} nhưng hãng chưa phát hành bản vá chính thức. Theo dõi advisory và không tự động reboot.`
        : decision === "VERIFICATION_PENDING"
          ? `${label} đang chờ xác minh sau cập nhật/reboot (kernel đang chạy khác bản vá đã cài).`
          : decision === "AUTO_CLOSABLE"
            ? `${label} đã xác minh ${input.applicability}; giữ nguyên severity gốc từ Wazuh để lưu vết.`
            : `${label}: ${rangeLabel}, ưu tiên khắc phục ${remediationPriority}, độ tin cậy bằng chứng ${confidence}.`;

  return {
    policyVersion: POLICY_VERSION,
    eventClass: "VULNERABILITY",
    applicability: input.applicability,
    patchStatus,
    environmentalRisk,
    riskLowExact,
    riskHighExact,
    riskLow: Math.round(riskLowExact),
    riskHigh: Math.round(riskHighExact),
    remediationPriority,
    investigationPriority,
    effectivePriority,
    decision,
    confidence,
    coveragePct,
    dimensions: { S, X, E, B },
    reasonCodes: [...new Set(reasonCodes)],
    nextActions: [...new Set(nextActions)],
    readOnlyChecks: linuxDiagnosticChecks(input.cveId, input.packageName),
    explanationVi,
    reviewDueAt: computeReviewDueAt(effectivePriority, now).toISOString(),
  };
}

export function evaluateSecurityEventRisk(input: SecurityEventRiskInput): RiskAssessmentV2 {
  const now = input.now ?? new Date();
  const reasonCodes: string[] = [];
  const nextActions: string[] = [];
  const highSource =
    input.sourceRuleLevel === "high" ||
    input.sourceRuleLevel === "critical" ||
    (input.ruleLevel ?? 0) >= 10;

  let priority: ConcretePriority = "P3";
  let decision: TriageDecisionV2 = "NEEDS_REVIEW";

  if (input.credibleCompromise) {
    priority = "P1";
    decision = "ESCALATE";
    reasonCodes.push("CREDIBLE_COMPROMISE_INDICATOR");
    nextActions.push("Escalate immediately to SOC Analyst / IT Manager for incident containment review.");
  } else if (input.aiSuspectedCompromise) {
    priority = "P2";
    decision = "ESCALATE";
    reasonCodes.push("AI_SUGGESTS_P1_CONFIRMATION");
    nextActions.push("AI suspects a compromise: confirm or reject P1 within 60 minutes.");
  } else if (highSource || (input.hostileVerdict && (input.businessTier === "TIER_0" || input.businessTier === "PRODUCTION"))) {
    priority = "P2";
    decision = "NEEDS_REVIEW";
    if (highSource) reasonCodes.push("HIGH_SOURCE_SIGNAL");
    if (input.hostileVerdict) reasonCodes.push("HOSTILE_VERDICT_CRITICAL_ASSET");
    nextActions.push("Review correlated logs, user/process identity, and asset exposure.");
  } else if (input.validatedBenign) {
    priority = "P4";
    decision = "AUTO_CLOSABLE";
    reasonCodes.push("VALIDATED_BENIGN");
  } else if (input.controlsEffective) {
    priority = "P3";
    decision = "NEEDS_REVIEW";
    reasonCodes.push("CONTROLS_EFFECTIVE");
  } else {
    priority = "P3";
    decision = "NEEDS_EVIDENCE";
    reasonCodes.push("EVENT_CONTEXT_INCOMPLETE");
  }

  if (input.assetLinkStatus !== "LINKED_VERIFIED") {
    reasonCodes.push("ASSET_LINK_UNVERIFIED");
    nextActions.push("Verify host mapping in /soc/devices.");
  }

  const score = priority === "P1" ? 90 : priority === "P2" ? 65 : priority === "P3" ? 40 : 15;
  const band = bandForScore(score);
  const dim: RiskDimensionScore = {
    low: score,
    high: score,
    state: input.credibleCompromise || input.validatedBenign ? "VERIFIED" : "INFERRED",
    reason: reasonCodes[0] ?? input.eventClass,
  };

  const explanationVi =
    priority === "P1"
      ? `Phát hiện dấu hiệu xâm nhập/rủi ro nghiêm trọng (${input.eventClass}), ưu tiên điều tra P1 bất kể Wazuh rule level.`
      : `Sự kiện ${input.eventClass}: ưu tiên ${priority}, trạng thái ${decision}. Cần xác minh thêm ngữ cảnh thiết bị và log liên quan.`;

  return {
    policyVersion: POLICY_VERSION,
    eventClass: input.eventClass,
    applicability: "UNKNOWN",
    patchStatus: "UNKNOWN",
    environmentalRisk: band,
    riskLowExact: score,
    riskHighExact: score,
    riskLow: score,
    riskHigh: score,
    remediationPriority: priority,
    investigationPriority: priority,
    effectivePriority: priority,
    decision,
    confidence: input.assetLinkStatus === "LINKED_VERIFIED" ? "MEDIUM" : "LOW",
    coveragePct: input.assetLinkStatus === "LINKED_VERIFIED" ? 65 : 35,
    dimensions: { S: dim, X: dim, E: dim, B: dim },
    reasonCodes: [...new Set(reasonCodes)],
    nextActions: [...new Set(nextActions)],
    readOnlyChecks: [],
    explanationVi,
    // An unconfirmed P1 suggestion keeps the P1 review clock.
    reviewDueAt: computeReviewDueAt(input.aiSuspectedCompromise ? "P1" : priority, now).toISOString(),
  };
}
