import type { SocRule } from "@/generated/prisma/client";

import { FINDINGS_INDEX, indexerSearch, totalHits } from "./indexerClient";
import { TARGET_PLATFORMS, type TargetPlatform } from "./rulePolicy";
import { listSocRules, MITRE_TACTIC_ALIASES, MITRE_TACTIC_IDS, resolveMitreTacticId } from "./rulesService";

const STIX_URL =
  process.env.MITRE_STIX_URL?.trim() ||
  "https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack-20.2.json";
const DEFAULT_ATTACK_VERSION = "v20.2";
const CACHE_TTL_MS = 24 * 3600_000;
const RETRY_AFTER_FAILURE_MS = 5 * 60_000;
const VALIDATION_MAX_AGE_MS = 30 * 24 * 3600_000;

export interface MitreTechnique {
  id: string;
  name: string;
  platforms?: string[];
  parentId?: string | null;
}

export interface MitreTactic {
  id: string;
  name: string;
  techniques: MitreTechnique[];
}

export interface MitreData {
  source: "stix" | "stale-cache" | "offline";
  version: string;
  tactics: MitreTactic[];
}

interface StixObject {
  type: string;
  name?: string;
  revoked?: boolean;
  x_mitre_deprecated?: boolean;
  x_mitre_shortname?: string;
  x_mitre_version?: string;
  x_mitre_platforms?: string[];
  kill_chain_phases?: { phase_name: string }[];
  external_references?: { source_name?: string; external_id?: string }[];
}

let cached: { version: string; tactics: MitreTactic[]; expiresAt: number } | null = null;
let inFlight: Promise<{ version: string; tactics: MitreTactic[] }> | null = null;
let failedUntil = 0;

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function emptyMatrix(): MitreTactic[] {
  return Object.entries(MITRE_TACTIC_IDS).map(([name, id]) => ({ id, name, techniques: [] }));
}

async function fetchStix(): Promise<{ version: string; tactics: MitreTactic[] }> {
  const response = await fetch(STIX_URL, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`MITRE STIX fetch failed (HTTP ${response.status}).`);
  const bundle = (await response.json()) as { objects?: StixObject[] };
  const objects = bundle.objects ?? [];

  // Read STIX collection version when available (dynamic versioning, no hardcoded count).
  const collection = objects.find((obj) => obj.type === "x-mitre-collection");
  const version = collection?.x_mitre_version ? `v${collection.x_mitre_version.replace(/^v/i, "")}` : DEFAULT_ATTACK_VERSION;

  // Read tactics dynamically from x-mitre-tactic objects when present.
  const tacticMap = new Map<string, MitreTactic>();
  for (const obj of objects) {
    if (obj.type !== "x-mitre-tactic" || obj.revoked || obj.x_mitre_deprecated) continue;
    const extId = obj.external_references?.find((r) => r.source_name === "mitre-attack")?.external_id;
    const phase = obj.x_mitre_shortname ?? (obj.name ? slug(obj.name) : "");
    if (!extId || !obj.name || !phase) continue;
    tacticMap.set(phase, { id: extId, name: obj.name, techniques: [] });
  }

  const tactics =
    tacticMap.size > 0
      ? [...tacticMap.values()]
      : emptyMatrix();
  const bySlug =
    tacticMap.size > 0
      ? tacticMap
      : new Map(tactics.map((t) => [slug(t.name), t]));

  for (const object of objects) {
    if (object.type !== "attack-pattern" || object.revoked || object.x_mitre_deprecated) continue;
    const id = object.external_references?.find((r) => r.source_name === "mitre-attack")?.external_id;
    if (!id || !object.name) continue;
    const parentId = id.includes(".") ? id.split(".")[0]! : null;
    for (const phase of object.kill_chain_phases ?? []) {
      bySlug.get(phase.phase_name)?.techniques.push({
        id,
        name: object.name,
        platforms: object.x_mitre_platforms ?? [],
        parentId,
      });
    }
  }
  if (tactics.every((t) => t.techniques.length === 0)) throw new Error("MITRE STIX bundle was empty.");
  return { version, tactics };
}

async function offlineMatrix(): Promise<MitreTactic[]> {
  const tactics = emptyMatrix();
  try {
    for (const rule of await listSocRules()) {
      const normalizedTactic = (rule.mitreTactic && MITRE_TACTIC_ALIASES[rule.mitreTactic]) || rule.mitreTactic;
      const tactic = tactics.find((t) => t.name === normalizedTactic);
      const id = rule.mitreTechniqueId;
      if (tactic && id && !tactic.techniques.some((t) => t.id === id)) {
        tactic.techniques.push({
          id,
          name: rule.mitreTechnique ?? id,
          parentId: id.includes(".") ? id.split(".")[0]! : null,
          platforms: rule.targetPlatforms ?? [],
        });
      }
    }
  } catch {
    console.warn("SOC rules unavailable for the offline MITRE matrix.");
  }
  return tactics;
}

export async function getMitreData(): Promise<MitreData> {
  if (cached && cached.expiresAt > Date.now()) {
    return { source: "stix", version: cached.version, tactics: cached.tactics };
  }
  if (failedUntil <= Date.now()) {
    try {
      inFlight ??= fetchStix().finally(() => {
        inFlight = null;
      });
      const fetched = await inFlight;
      cached = { ...fetched, expiresAt: Date.now() + CACHE_TTL_MS };
      return { source: "stix", version: fetched.version, tactics: fetched.tactics };
    } catch {
      failedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
    }
  }
  if (cached) return { source: "stale-cache", version: cached.version, tactics: cached.tactics };
  return { source: "offline", version: DEFAULT_ATTACK_VERSION, tactics: await offlineMatrix() };
}

export async function getMitreStats(timeRange: string) {
  const response = await indexerSearch(FINDINGS_INDEX, {
    size: 0,
    track_total_hits: true,
    query: {
      bool: {
        filter: [
          { range: { "@timestamp": { gte: `now-${timeRange}` } } },
          {
            bool: {
              should: [
                { exists: { field: "rule.mitre.id" } },
                { exists: { field: "threat.technique.id" } },
                { exists: { field: "wazuh.rule.mitre.technique.id" } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    },
    aggs: {
      tactics: { terms: { field: "rule.mitre.tactic", size: 25 } },
      techniques: { terms: { field: "rule.mitre.id", size: 250 } },
      wcsTactics: { terms: { field: "threat.tactic.name", size: 25 } },
      wcsTechniques: { terms: { field: "threat.technique.id", size: 250 } },
      ruleTactics: { terms: { field: "wazuh.rule.mitre.tactic.name", size: 25 } },
      ruleTechniques: { terms: { field: "wazuh.rule.mitre.technique.id", size: 250 } },
      ruleSubtechniques: { terms: { field: "wazuh.rule.mitre.subtechnique.id", size: 250 } },
    },
  });
  const tacticCounts = new Map<string, number>();
  for (const b of [
    ...(response.aggregations?.tactics?.buckets ?? []),
    ...(response.aggregations?.wcsTactics?.buckets ?? []),
    ...(response.aggregations?.ruleTactics?.buckets ?? []),
  ]) {
    const rawName = String(b.key);
    const name = MITRE_TACTIC_ALIASES[rawName] ?? rawName;
    tacticCounts.set(name, (tacticCounts.get(name) ?? 0) + b.doc_count);
  }
  const techniqueCounts = new Map<string, number>();
  for (const b of [
    ...(response.aggregations?.techniques?.buckets ?? []),
    ...(response.aggregations?.wcsTechniques?.buckets ?? []),
    ...(response.aggregations?.ruleTechniques?.buckets ?? []),
    ...(response.aggregations?.ruleSubtechniques?.buckets ?? []),
  ]) {
    const id = String(b.key);
    techniqueCounts.set(id, (techniqueCounts.get(id) ?? 0) + b.doc_count);
  }
  return {
    total: totalHits(response),
    tactics: [...tacticCounts.entries()].map(([name, count]) => ({
      id: resolveMitreTacticId(name),
      name,
      count,
    })),
    techniques: [...techniqueCounts.entries()].map(([id, count]) => ({ id, count })),
  };
}

export type CoverageCellState = "VALIDATED" | "READY" | "MAPPED" | "GAP" | "N/A";

export interface CoverageCell {
  platform: TargetPlatform;
  state: CoverageCellState;
  ruleId: string;
  ruleCode: string;
  observedCount: number;
  gapReason: string | null;
}

export interface CoverageRow {
  ruleId: string;
  code: string;
  name: string;
  ruleKind: string;
  owner: string | null;
  mitreTactic: string | null;
  mitreTechniqueId: string | null;
  revision: number;
  cells: CoverageCell[];
}

export interface CoverageGapItem {
  ruleId: string;
  code: string;
  name: string;
  owner: string | null;
  state: "GAP" | "UNTESTED" | "TEST_EXPIRED" | "DETECTOR_DISABLED" | "MISSING_SOURCE";
  reason: string;
  platforms: string[];
  mitreTechniqueId: string | null;
}

export interface MitreCoverageReport {
  attackVersion: string;
  evaluatedAt: string;
  inScopePairs: number;
  mappedPairs: number;
  readyPairs: number;
  validatedPairs: number;
  validatedPct: number | null;
  platforms: readonly TargetPlatform[];
  rows: CoverageRow[];
  gaps: CoverageGapItem[];
}

function isTestFresh(lastTestedAt: Date | string | null | undefined, now: Date): boolean {
  if (!lastTestedAt) return false;
  const ts = new Date(lastTestedAt).getTime();
  if (Number.isNaN(ts)) return false;
  return now.getTime() - ts <= VALIDATION_MAX_AGE_MS;
}

/**
 * Computes auditable pair-based coverage (`Scenario × Platform`):
 * - Coverage % = Validated pairs / Approved in-scope pairs (null when denominator is 0).
 * - Multi-tactic techniques are NEVER multiplied into extra credit.
 * - Observed alert counts are strictly independent from validation state.
 */
export function computeMitreCoverageReport(
  rules: readonly Partial<SocRule>[],
  observedTechniques: readonly { id: string; count: number }[],
  options: { attackVersion?: string; now?: Date } = {},
): MitreCoverageReport {
  const now = options.now ?? new Date();
  const observedMap = new Map<string, number>();
  for (const t of observedTechniques) {
    observedMap.set(t.id.toUpperCase(), (observedMap.get(t.id.toUpperCase()) ?? 0) + t.count);
  }

  let inScopePairs = 0;
  let mappedPairs = 0;
  let readyPairs = 0;
  let validatedPairs = 0;
  const rows: CoverageRow[] = [];
  const gaps: CoverageGapItem[] = [];

  for (const rule of rules) {
    if (rule.isExclusion || rule.ruleKind === "EXCLUSION" || rule.archivedAt) continue;
    const platforms = (rule.targetPlatforms ?? []).filter((p): p is TargetPlatform =>
      (TARGET_PLATFORMS as readonly string[]).includes(p),
    );
    const hasTechnique = Boolean(rule.mitreTechniqueId?.trim());
    const hasBinding =
      (rule.wazuhRuleIds?.length ?? 0) > 0 || (rule.nativeRuleUuids?.length ?? 0) > 0;
    const freshTest = isTestFresh(rule.lastTestedAt, now);

    let effectiveState: CoverageCellState;
    let gapCode: CoverageGapItem["state"] | null = null;
    let gapText: string | null = rule.gapReason ?? null;

    if (!rule.enabled) {
      effectiveState = "GAP";
      gapCode = "DETECTOR_DISABLED";
      gapText = gapText || "Rule is disabled in PACE.";
    } else if (!hasBinding) {
      effectiveState = "GAP";
      gapCode = "MISSING_SOURCE";
      gapText = gapText || "Missing Wazuh 5.0 UUID or numeric rule ID binding.";
    } else if (rule.validationStatus === "VALIDATED" && freshTest) {
      effectiveState = "VALIDATED";
    } else if (rule.validationStatus === "VALIDATED" && !freshTest) {
      effectiveState = "READY";
      gapCode = "TEST_EXPIRED";
      gapText = "Validation test expired (> 30 days). Re-run positive/negative/missing-data tests.";
    } else if (rule.validationStatus === "READY") {
      effectiveState = "READY";
      gapCode = "UNTESTED";
      gapText = gapText || "Ready for validation test suite.";
    } else if (rule.validationStatus === "GAP") {
      effectiveState = "GAP";
      gapCode = "GAP";
      gapText = gapText || "Incomplete detection coverage.";
    } else {
      effectiveState = "MAPPED";
      gapCode = "UNTESTED";
      gapText = gapText || "Mapped only; source & detector readiness not yet verified.";
    }

    const techId = rule.mitreTechniqueId?.toUpperCase() ?? null;
    const observedCount = techId
      ? [...observedMap.entries()].reduce(
          (sum, [key, cnt]) => (key === techId || key.startsWith(`${techId}.`) ? sum + cnt : sum),
          0,
        )
      : 0;

    const cells: CoverageCell[] = TARGET_PLATFORMS.map((platform) => {
      if (!platforms.includes(platform)) {
        return {
          platform,
          state: "N/A",
          ruleId: rule.id ?? "",
          ruleCode: rule.code ?? "",
          observedCount: 0,
          gapReason: null,
        };
      }
      inScopePairs += 1;
      if (hasTechnique || rule.ruleKind === "HEALTH") mappedPairs += 1;
      if (effectiveState === "READY" || effectiveState === "VALIDATED") readyPairs += 1;
      if (effectiveState === "VALIDATED") validatedPairs += 1;

      return {
        platform,
        state: effectiveState,
        ruleId: rule.id ?? "",
        ruleCode: rule.code ?? "",
        observedCount,
        gapReason: effectiveState === "VALIDATED" ? null : gapText,
      };
    });

    if (gapCode && platforms.length > 0) {
      gaps.push({
        ruleId: rule.id ?? "",
        code: rule.code ?? "",
        name: rule.name ?? "",
        owner: rule.owner ?? null,
        state: gapCode,
        reason: gapText ?? "Needs attention",
        platforms,
        mitreTechniqueId: rule.mitreTechniqueId ?? null,
      });
    }

    rows.push({
      ruleId: rule.id ?? "",
      code: rule.code ?? "",
      name: rule.name ?? "",
      ruleKind: rule.ruleKind ?? "DETECTION",
      owner: rule.owner ?? null,
      mitreTactic: rule.mitreTactic ?? null,
      mitreTechniqueId: rule.mitreTechniqueId ?? null,
      revision: rule.revision ?? 1,
      cells,
    });
  }

  return {
    attackVersion: options.attackVersion ?? DEFAULT_ATTACK_VERSION,
    evaluatedAt: now.toISOString(),
    inScopePairs,
    mappedPairs,
    readyPairs,
    validatedPairs,
    validatedPct: inScopePairs > 0 ? Math.round((validatedPairs / inScopePairs) * 1000) / 10 : null,
    platforms: TARGET_PLATFORMS,
    rows,
    gaps,
  };
}

/** Exports a sanitized ATT&CK Navigator v4.5 layer JSON (zero internal hostnames, IPs, or secrets). */
export function buildNavigatorLayer(
  rules: readonly Partial<SocRule>[],
  observedTechniques: readonly { id: string; count: number }[],
  attackVersion = DEFAULT_ATTACK_VERSION,
) {
  const byTech = new Map<string, { score: number; comment: Set<string>; enabled: boolean }>();

  for (const rule of rules) {
    if (rule.isExclusion || rule.ruleKind === "EXCLUSION" || rule.archivedAt) continue;
    const id = rule.mitreTechniqueId?.trim().toUpperCase();
    if (!id) continue;
    const entry = byTech.get(id) ?? { score: 0, comment: new Set<string>(), enabled: false };
    const statusScore =
      rule.validationStatus === "VALIDATED" ? 3 : rule.validationStatus === "READY" ? 2 : 1;
    entry.score = Math.max(entry.score, rule.enabled ? statusScore : 0);
    entry.enabled = entry.enabled || Boolean(rule.enabled);
    if (rule.code) entry.comment.add(`${rule.code} (${rule.validationStatus ?? "MAPPED"})`);
    byTech.set(id, entry);
  }

  for (const obs of observedTechniques) {
    const id = obs.id.trim().toUpperCase();
    if (!id || obs.count <= 0) continue;
    const entry = byTech.get(id) ?? { score: 0, comment: new Set<string>(), enabled: false };
    entry.comment.add(`Observed: ${obs.count}`);
    byTech.set(id, entry);
  }

  const versionNum = attackVersion.replace(/^v/i, "");
  return {
    name: `PACE SOC Coverage (${attackVersion})`,
    versions: {
      attack: versionNum,
      navigator: "4.9.1",
      layer: "4.5",
    },
    domain: "enterprise-attack",
    description: "Sanitized PACE SOC detection coverage layer (no internal IPs, hostnames, or secrets).",
    legendItems: [
      { label: "Validated", color: "#10b981" },
      { label: "Ready (untested)", color: "#38bdf8" },
      { label: "Mapped only", color: "#f59e0b" },
      { label: "Gap / Disabled", color: "#64748b" },
    ],
    techniques: [...byTech.entries()].map(([techniqueID, data]) => ({
      techniqueID,
      score: data.score,
      color:
        data.score >= 3
          ? "#10b981"
          : data.score === 2
            ? "#38bdf8"
            : data.score === 1
              ? "#f59e0b"
              : "#64748b",
      comment: [...data.comment].join(" · "),
      enabled: true,
    })),
  };
}
