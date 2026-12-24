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
