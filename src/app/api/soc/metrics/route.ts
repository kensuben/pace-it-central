import { z } from "zod";

import { isAllowedAgentIp } from "@/lib/security";
import { requireAuth } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { fetchNodeMetrics } from "@/server/soc/metricsService";

import { handle, parseQuery } from "../system/_shared";

const schema = z.object({
  ip: z.string().refine(isAllowedAgentIp, "Only private or loopback IPv4 addresses are allowed."),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { ip } = parseQuery(request, schema);
    try {
      return apiSuccess({ available: true, ip, metrics: await fetchNodeMetrics(ip), timestamp: Date.now() });
    } catch {
      return apiSuccess({ available: false, ip, metrics: null, message: "Node Exporter is unreachable." });
    }
  });
}
