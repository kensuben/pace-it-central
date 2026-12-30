import type { EvidenceRecord } from "./riskPolicyEngine";
import { getVulnerabilities } from "./vulnerabilityService";

const CVE_REGEX = /^CVE-\d{4}-\d{4,}$/i;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CISA_KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const FIRST_EPSS_URL = "https://api.first.org/data/v1/epss";

export interface CtiEnrichmentResult {
  cveId: string;
  cvssScore: number | null;
  vendorPriority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  packageName: string | null;
  packageVersion: string | null;
  kevListed: boolean | null;
  epssScore: number | null;
  references: string[];
  evidence: EvidenceRecord[];
}

let kevCache: { fetchedAt: number; cves: Set<string> } | null = null;
const epssCache = new Map<string, { fetchedAt: number; score: number | null }>();

function mapVendorSeverity(raw: string | null | undefined): CtiEnrichmentResult["vendorPriority"] {
  const value = (raw ?? "").trim().toUpperCase();
  if (value === "CRITICAL") return "CRITICAL";
  if (value === "HIGH") return "HIGH";
  if (value === "MEDIUM") return "MEDIUM";
  if (value === "LOW") return "LOW";
  return null;
}

export async function lookupCisaKev(
  cveId: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean | null> {
  const normalized = cveId.toUpperCase();
  if (!CVE_REGEX.test(normalized)) return null;
  if (kevCache && Date.now() - kevCache.fetchedAt < CACHE_TTL_MS) {
    return kevCache.cves.has(normalized);
  }
  try {
    const response = await fetchFn(CISA_KEV_URL, {
      signal: AbortSignal.timeout(6000),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      vulnerabilities?: Array<{ cveID?: string }>;
    };
    const set = new Set<string>();
    for (const entry of body.vulnerabilities ?? []) {
      if (typeof entry.cveID === "string") set.add(entry.cveID.toUpperCase());
    }
    kevCache = { fetchedAt: Date.now(), cves: set };
    return set.has(normalized);
  } catch {
    return null;
  }
}

export async function lookupFirstEpss(
  cveId: string,
  fetchFn: typeof fetch = fetch,
): Promise<number | null> {
  const normalized = cveId.toUpperCase();
  if (!CVE_REGEX.test(normalized)) return null;
  const cached = epssCache.get(normalized);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.score;
  }
  try {
    const response = await fetchFn(`${FIRST_EPSS_URL}?cve=${encodeURIComponent(normalized)}`, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: Array<{ epss?: string }> };
    const raw = body.data?.[0]?.epss;
    const parsed = raw !== undefined ? Number.parseFloat(raw) : Number.NaN;
    const score = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : null;
    epssCache.set(normalized, { fetchedAt: Date.now(), score });
    return score;
  } catch {
    return null;
  }
}

/** EPSS for many CVEs in batches. Missing entries mean "unknown", never zero. */
export async function lookupFirstEpssBatch(
  cveIds: readonly string[],
  fetchFn: typeof fetch = fetch,
): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  const ids = [...new Set(cveIds.map((id) => id.toUpperCase()))].filter((id) => CVE_REGEX.test(id));
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const response = await fetchFn(`${FIRST_EPSS_URL}?cve=${ids.slice(i, i + 100).join(",")}&limit=100`, {
        signal: AbortSignal.timeout(10_000),
        headers: { Accept: "application/json" },
      });
      if (!response.ok) continue;
      const body = (await response.json()) as { data?: Array<{ cve?: string; epss?: string }> };
      for (const { cve, epss } of body.data ?? []) {
        const score = Number.parseFloat(epss ?? "");
        if (cve && score >= 0 && score <= 1) scores.set(cve.toUpperCase(), score);
      }
    } catch {
      // Keep the batches that worked; the next run retries the rest.
    }
  }
  return scores;
}

export async function enrichCveContext(
  cveId: string,
  agentId?: string | null,
  options: { fetchFn?: typeof fetch; skipExternal?: boolean } = {},
): Promise<CtiEnrichmentResult> {
  const normalized = cveId.trim().toUpperCase();
  const references = CVE_REGEX.test(normalized)
    ? [
        `https://ubuntu.com/security/${normalized}`,
        `https://nvd.nist.gov/vuln/detail/${normalized}`,
      ]
    : [];
  const evidence: EvidenceRecord[] = [];
  const retrievedAt = new Date().toISOString();

  if (!CVE_REGEX.test(normalized)) {
    return {
      cveId: normalized,
      cvssScore: null,
      vendorPriority: null,
      packageName: null,
      packageVersion: null,
      kevListed: null,
      epssScore: null,
      references,
      evidence,
    };
  }

  const skipExternal =
    options.skipExternal ??
    (process.env.VITEST === "true" || process.env.SOC_CTI_ENRICHMENT_ENABLED === "false");

  let cvssScore: number | null = null;
  let vendorPriority: CtiEnrichmentResult["vendorPriority"] = null;
  let packageName: string | null = null;
  let packageVersion: string | null = null;

  try {
    const state = await getVulnerabilities({
      search: normalized,
      agentId: agentId ?? undefined,
      limit: 5,
    });
    const exact = state.items.find((item) => item.cve.toUpperCase() === normalized) ?? state.items[0];
    if (exact) {
      cvssScore = typeof exact.score === "number" ? exact.score : null;
      vendorPriority = mapVendorSeverity(exact.severity);
      packageName = exact.packageName ?? null;
      packageVersion = exact.packageVersion ?? null;
      evidence.push({
        id: `ev-wazuh-vuln-${normalized}`,
        category: "vulnerability_state",
        key: "wazuh.states.vulnerabilities",
        value: {
          cve: normalized,
          severity: exact.severity,
          cvss: cvssScore,
          packageName,
          packageVersion,
        },
        state: "VERIFIED",
        provider: "Wazuh 5.0 Indexer",
        ref: normalized,
        observedAt: exact.detectedAt ?? retrievedAt,
        confidence: "HIGH",
      });
    }
  } catch {
    evidence.push({
      id: `ev-wazuh-vuln-${normalized}`,
      category: "vulnerability_state",
      key: "wazuh.states.vulnerabilities",
      value: null,
      state: "UNKNOWN",
      provider: "Wazuh 5.0 Indexer",
      ref: normalized,
      observedAt: null,
      confidence: "LOW",
    });
  }

  const [kevListed, epssScore] = skipExternal
    ? [null, null]
    : await Promise.all([
        lookupCisaKev(normalized, options.fetchFn),
        lookupFirstEpss(normalized, options.fetchFn),
      ]);

  evidence.push({
    id: `ev-kev-${normalized}`,
    category: "threat_intel",
    key: "cisa.kev",
    value: kevListed,
    state: kevListed === null ? "UNKNOWN" : "VERIFIED",
    provider: "CISA KEV",
    ref: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    observedAt: kevListed === null ? null : retrievedAt,
    confidence: kevListed === null ? "LOW" : "HIGH",
  });

  evidence.push({
    id: `ev-epss-${normalized}`,
    category: "threat_intel",
    key: "first.epss",
    value: epssScore,
    state: epssScore === null ? "UNKNOWN" : "VERIFIED",
    provider: "FIRST EPSS",
    ref: `${FIRST_EPSS_URL}?cve=${normalized}`,
    observedAt: epssScore === null ? null : retrievedAt,
    confidence: epssScore === null ? "LOW" : "MEDIUM",
  });

  return {
    cveId: normalized,
    cvssScore,
    vendorPriority,
    packageName,
    packageVersion,
    kevListed,
    epssScore,
    references,
    evidence,
  };
}
