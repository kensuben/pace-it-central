import { isBlockedIpAddress } from "@/lib/security";
import { requireAuth } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import {
  getCachedAttackOrigins,
  mergePublicSourceIpBuckets,
  resolveTopAttackOrigins,
  setCachedAttackOrigins,
} from "@/server/soc/geoipService";
import { ALERT_INDEX, indexerSearch } from "@/server/soc/indexerClient";

import { handle, upstream } from "../system/_shared";

async function topAttackers() {
  const response = await indexerSearch(ALERT_INDEX, {
    size: 0,
    query: { range: { "@timestamp": { gte: "now-7d" } } },
    aggs: {
      sources_wcs: { terms: { field: "source.ip", size: 500 } },
      sources_legacy: { terms: { field: "data.srcip", size: 500 } },
      sources_alt: { terms: { field: "data.src_ip", size: 500 } },
    },
  });

  const counts = mergePublicSourceIpBuckets({
    wcsBuckets: response.aggregations?.sources_wcs?.buckets,
    legacyBuckets: response.aggregations?.sources_legacy?.buckets,
    altBuckets: response.aggregations?.sources_alt?.buckets,
  });

  // Fallback to PostgreSQL SocAlertEvent.srcIp if OpenSearch returned zero public IPs.
  if (counts.size === 0) {
    try {
      const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const rows = await getPrismaClient().socAlertEvent.groupBy({
        by: ["srcIp"],
        where: { srcIp: { not: null }, occurredAt: { gte: since7d } },
        _count: { _all: true },
      });
      for (const row of rows) {
        const ip = row.srcIp?.trim();
        if (!ip || isBlockedIpAddress(ip)) continue;
        counts.set(ip, Math.max(counts.get(ip) ?? 0, row._count._all));
      }
    } catch {
      // Ignore DB fallback error and return empty result.
    }
  }

  return resolveTopAttackOrigins(counts);
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return upstream({ locations: [], unresolvedSources: [] }, async () => {
      const cached = getCachedAttackOrigins();
      if (cached) return cached;
      const result = await topAttackers();
      setCachedAttackOrigins(result.locations, result.unresolvedSources);
      return result;
    });
  });
}
