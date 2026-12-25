import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { getMitreStats } from "@/server/soc/mitreService";

import { handle, parseQuery, timeRangeSchema, upstream } from "../../system/_shared";

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { timeRange } = parseQuery(request, z.object({ timeRange: timeRangeSchema }));
    return upstream({ total: 0, tactics: [], techniques: [] }, () => getMitreStats(timeRange));
  });
}
