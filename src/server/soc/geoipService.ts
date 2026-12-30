import { isBlockedIpAddress } from "@/lib/security";

const HIT_TTL_MS = 24 * 3600_000;
const ERROR_TTL_MS = 5 * 60_000;
const CACHE_MAX = 2000;
const MAX_UNCACHED = 30;

export interface GeoLocation {
  ip: string;
  country: string;
  countryCode: string;
  city: string | null;
  latitude: number;
  longitude: number;
}

const cache = new Map<string, { value: GeoLocation | null; expiresAt: number }>();

export function resetGeoipCache(): void {
  cache.clear();
}

/** GEOIP_API_URL may contain `{ip}`; otherwise the address is appended as a path segment. */
function lookupUrl(ip: string): string {
  const base = process.env.GEOIP_API_URL?.trim() || "https://ipwho.is/{ip}";
  const encoded = encodeURIComponent(ip);
  return base.includes("{ip}") ? base.replace("{ip}", encoded) : `${base.replace(/\/+$/, "")}/${encoded}`;
}

async function lookup(ip: string): Promise<GeoLocation | null> {
  try {
    const response = await fetch(lookupUrl(ip), { redirect: "manual", signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, unknown>;
    const latitude = Number(body.latitude ?? body.lat);
    const longitude = Number(body.longitude ?? body.lon);
    const country = body.country ?? body.country_name;
    if (body.success === false || typeof country !== "string" || !Number.isFinite(latitude + longitude)) return null;
    return {
      ip,
      country,
      countryCode: String(body.country_code ?? body.countryCode ?? ""),
      city: typeof body.city === "string" ? body.city : null,
      latitude,
      longitude,
    };
  } catch {
    return null;
  }
}

/** Private addresses and unresolved lookups are omitted from the result. */
export async function lookupGeoIps(ips: string[]): Promise<GeoLocation[]> {
  if (process.env.GEOIP_DISABLED?.trim().toLowerCase() === "true") return [];
  const results: GeoLocation[] = [];
  const uncached: string[] = [];
  for (const ip of new Set(ips)) {
    if (isBlockedIpAddress(ip)) continue;
    const entry = cache.get(ip);
    if (entry && entry.expiresAt > Date.now()) {
      if (entry.value) results.push(entry.value);
    } else if (uncached.length < MAX_UNCACHED) {
      uncached.push(ip);
    }
  }
  await Promise.all(
    uncached.map(async (ip) => {
      const value = await lookup(ip);
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(ip, { value, expiresAt: Date.now() + (value ? HIT_TTL_MS : ERROR_TTL_MS) });
      if (value) results.push(value);
    }),
  );
  return results;
}

export type AttackerLocation = GeoLocation & { count: number };
export type UnresolvedSource = { ip: string; count: number };

let originsCache: {
  expiresAt: number;
  locations: AttackerLocation[];
  unresolvedSources: UnresolvedSource[];
} | null = null;

export function resetGeoipRouteCache(): void {
  originsCache = null;
}

export interface AttackerSourcesInput {
  wcsBuckets?: Array<{ key: string | number; doc_count: number }>;
  legacyBuckets?: Array<{ key: string | number; doc_count: number }>;
  altBuckets?: Array<{ key: string | number; doc_count: number }>;
}

/** Merges Wazuh 5.0 `source.ip` and legacy `data.srcip`/`data.src_ip` buckets without double-counting. */
export function mergePublicSourceIpBuckets(input: AttackerSourcesInput): Map<string, number> {
  const counts = new Map<string, number>();
  const all = [
    ...(input.wcsBuckets ?? []),
    ...(input.legacyBuckets ?? []),
    ...(input.altBuckets ?? []),
  ];
  for (const bucket of all) {
    const ip = String(bucket.key ?? "").trim();
    if (!ip || isBlockedIpAddress(ip)) continue;
    const prev = counts.get(ip) ?? 0;
    counts.set(ip, Math.max(prev, bucket.doc_count));
  }
  return counts;
}

export async function resolveTopAttackOrigins(
  counts: Map<string, number>,
): Promise<{ locations: AttackerLocation[]; unresolvedSources: UnresolvedSource[] }> {
  const sorted = [...counts.entries()]
    .filter(([ip, count]) => Boolean(ip) && count > 0 && !isBlockedIpAddress(ip))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_UNCACHED);

  const topMap = new Map(sorted);
  const resolved = await lookupGeoIps([...topMap.keys()]);
  const resolvedIps = new Set(resolved.map((l) => l.ip));

  const locations: AttackerLocation[] = resolved
    .map((l) => ({ ...l, count: topMap.get(l.ip) ?? 0 }))
    .sort((a, b) => b.count - a.count);

  const unresolvedSources: UnresolvedSource[] = sorted
    .filter(([ip]) => !resolvedIps.has(ip))
    .map(([ip, count]) => ({ ip, count }));

  return { locations, unresolvedSources };
}

export function getCachedAttackOrigins() {
  if (originsCache && originsCache.expiresAt > Date.now()) {
    return {
      locations: originsCache.locations,
      unresolvedSources: originsCache.unresolvedSources,
    };
  }
  return null;
}

export function setCachedAttackOrigins(
  locations: AttackerLocation[],
  unresolvedSources: UnresolvedSource[],
  ttlMs = 5 * 60_000,
) {
  if (locations.length > 0 || unresolvedSources.length > 0) {
    originsCache = { expiresAt: Date.now() + ttlMs, locations, unresolvedSources };
  }
}
