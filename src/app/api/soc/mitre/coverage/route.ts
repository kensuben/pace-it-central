import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import {
  buildNavigatorLayer,
  computeMitreCoverageReport,
  getMitreData,
  getMitreStats,
} from "@/server/soc/mitreService";
import { listSocRules } from "@/server/soc/rulesService";

import { handle, parseQuery } from "../../system/_shared";

const schema = z.object({
  timeRange: z.enum(["24h", "7d", "30d"]).default("7d"),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { timeRange } = parseQuery(request, schema);

    const [rules, mitreData, stats] = await Promise.all([
      listSocRules({ includeArchived: false }),
      getMitreData(),
      getMitreStats(timeRange).catch(() => ({ total: 0, tactics: [], techniques: [] })),
    ]);

    const coverage = computeMitreCoverageReport(rules, stats.techniques, {
      attackVersion: mitreData.version,
    });
    const navigatorLayer = buildNavigatorLayer(rules, stats.techniques, mitreData.version);

    return apiSuccess({
      timeRange,
      attackVersion: mitreData.version,
      source: mitreData.source,
      tacticCount: mitreData.tactics.length,
      coverage,
      navigatorLayer,
    });
  });
}
