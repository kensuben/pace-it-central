import { isBlockedIpAddress } from "@/lib/security";
import { requireAuth } from "@/server/auth";
import { lookupGeoIps, type GeoLocation } from "@/server/soc/geoipService";
import { ALERT_INDEX, indexerSearch } from "@/server/soc/indexerClient";

import { handle, upstream } from "../system/_shared";

type Attacker = GeoLocation & { count: number };
let cached: { expiresAt: number; locations: Attacker[] } | null = null;

async function topAttackers(): Promise<Attacker[]> {
  const response = await indexerSearch(ALERT_INDEX, {
    size: 0,
    query: { range: { "@timestamp": { gte: "now-7d" } } },
    aggs: { sources: { terms: { field: "data.srcip", size: 500 } } },
  });
  const counts = new Map(
    (response.aggregations?.sources?.buckets ?? [])
      .filter((b) => !isBlockedIpAddress(String(b.key)))
      .slice(0, 30)
      .map((b) => [String(b.key), b.doc_count]),
  );
  const locations = await lookupGeoIps([...counts.keys()]);
  return locations.map((l) => ({ ...l, count: counts.get(l.ip) ?? 0 })).sort((a, b) => b.count - a.count);
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return upstream({ locations: [] }, async () => {
      if (cached && cached.expiresAt > Date.now()) return { locations: cached.locations };
      const locations = await topAttackers();
      // Do not pin an empty result: lookups may have failed transiently.
      if (locations.length) cached = { expiresAt: Date.now() + 10 * 60_000, locations };
      return { locations };
    });
  });
}
