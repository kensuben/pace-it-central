import { FINDINGS_INDEX, indexerSearch, totalHits } from "./indexerClient";
import { listSocRules, MITRE_TACTIC_IDS } from "./rulesService";

const STIX_URL =
  "https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json";
const CACHE_TTL_MS = 24 * 3600_000;
const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

export interface MitreTactic {
  id: string;
  name: string;
  techniques: { id: string; name: string }[];
}
export interface MitreData {
  source: "stix" | "stale-cache" | "offline";
  tactics: MitreTactic[];
}

interface StixObject {
  type: string;
  name?: string;
  revoked?: boolean;
  x_mitre_deprecated?: boolean;
  kill_chain_phases?: { phase_name: string }[];
  external_references?: { source_name?: string; external_id?: string }[];
}

let cached: { tactics: MitreTactic[]; expiresAt: number } | null = null;
let inFlight: Promise<MitreTactic[]> | null = null;
let failedUntil = 0;

const slug = (name: string) => name.toLowerCase().replace(/ /g, "-");

function emptyMatrix(): MitreTactic[] {
  return Object.entries(MITRE_TACTIC_IDS).map(([name, id]) => ({ id, name, techniques: [] }));
}

async function fetchStix(): Promise<MitreTactic[]> {
  const response = await fetch(STIX_URL, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`MITRE STIX fetch failed (HTTP ${response.status}).`);
  const bundle = (await response.json()) as { objects?: StixObject[] };
  const tactics = emptyMatrix();
  const bySlug = new Map(tactics.map((t) => [slug(t.name), t]));
  for (const object of bundle.objects ?? []) {
    if (object.type !== "attack-pattern" || object.revoked || object.x_mitre_deprecated) continue;
    const id = object.external_references?.find((r) => r.source_name === "mitre-attack")?.external_id;
    if (!id || !object.name) continue;
    for (const phase of object.kill_chain_phases ?? []) {
      bySlug.get(phase.phase_name)?.techniques.push({ id, name: object.name });
    }
  }
  if (tactics.every((t) => t.techniques.length === 0)) throw new Error("MITRE STIX bundle was empty.");
  return tactics;
}

async function offlineMatrix(): Promise<MitreTactic[]> {
  const tactics = emptyMatrix();
  try {
    for (const rule of await listSocRules()) {
      const tactic = tactics.find((t) => t.name === rule.mitreTactic);
      const id = rule.mitreTechniqueId;
      if (tactic && id && !tactic.techniques.some((t) => t.id === id)) {
        tactic.techniques.push({ id, name: rule.mitreTechnique ?? id });
      }
    }
  } catch {
    console.warn("SOC rules unavailable for the offline MITRE matrix.");
  }
  return tactics;
}

export async function getMitreData(): Promise<MitreData> {
  if (cached && cached.expiresAt > Date.now()) return { source: "stix", tactics: cached.tactics };
  if (failedUntil <= Date.now()) {
    try {
      inFlight ??= fetchStix().finally(() => {
        inFlight = null;
      });
      const tactics = await inFlight;
      cached = { tactics, expiresAt: Date.now() + CACHE_TTL_MS };
      return { source: "stix", tactics };
    } catch {
      failedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
    }
  }
  if (cached) return { source: "stale-cache", tactics: cached.tactics };
  return { source: "offline", tactics: await offlineMatrix() };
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
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    },
    aggs: {
      tactics: { terms: { field: "rule.mitre.tactic", size: 20 } },
      techniques: { terms: { field: "rule.mitre.id", size: 200 } },
      wcsTactics: { terms: { field: "threat.tactic.name", size: 20 } },
      wcsTechniques: { terms: { field: "threat.technique.id", size: 200 } },
    },
  });
  const tacticCounts = new Map<string, number>();
  for (const b of [
    ...(response.aggregations?.tactics?.buckets ?? []),
    ...(response.aggregations?.wcsTactics?.buckets ?? []),
  ]) {
    const name = String(b.key);
    tacticCounts.set(name, (tacticCounts.get(name) ?? 0) + b.doc_count);
  }
  const techniqueCounts = new Map<string, number>();
  for (const b of [
    ...(response.aggregations?.techniques?.buckets ?? []),
    ...(response.aggregations?.wcsTechniques?.buckets ?? []),
  ]) {
    const id = String(b.key);
    techniqueCounts.set(id, (techniqueCounts.get(id) ?? 0) + b.doc_count);
  }
  return {
    total: totalHits(response),
    tactics: [...tacticCounts.entries()].map(([name, count]) => ({
      id: MITRE_TACTIC_IDS[name] ?? null,
      name,
      count,
    })),
    techniques: [...techniqueCounts.entries()].map(([id, count]) => ({ id, count })),
  };
}
