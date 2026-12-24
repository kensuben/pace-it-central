import { z } from "zod";

import { getWazuhManagerHost } from "@/lib/env";
import { isAllowedAgentIp } from "@/lib/security";
import { requireAuth, requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";
import { checkIndexerHealth } from "@/server/soc/indexerClient";
import { fetchNodeMetrics } from "@/server/soc/metricsService";
import { getWazuhManagerSettings, resetWazuhClient, WazuhError, wazuhFetch } from "@/server/soc/wazuhClient";

import { handle, parseBody, parseQuery } from "../_shared";

const schema = z.object({
  agentIp: z.string().refine(isAllowedAgentIp, "Only private or loopback IPv4 addresses are allowed.").optional(),
});

async function checkManager() {
  try {
    await wazuhFetch("/manager/info");
    return { available: true };
  } catch (error) {
    return { available: false, message: error instanceof WazuhError ? error.message : "Manager check failed." };
  }
}

async function managerHost(): Promise<string | null> {
  const settings = await getWazuhManagerSettings();
  return settings ? new URL(settings.url).hostname : getWazuhManagerHost();
}

async function checkNodeExporter(agentIp?: string) {
  const ip = agentIp ?? (await managerHost());
  if (!ip || !isAllowedAgentIp(ip)) return { available: false, message: "No private Node Exporter address to check." };
  try {
    await fetchNodeMetrics(ip);
    return { available: true, ip };
  } catch {
    return { available: false, ip, message: "Node Exporter is unreachable." };
  }
}

async function diagnose(agentIp?: string) {
  const [manager, indexer, nodeExporter] = await Promise.all([
    checkManager(),
    checkIndexerHealth(),
    checkNodeExporter(agentIp),
  ]);
  return apiSuccess({ manager, indexer, nodeExporter, checkedAt: new Date().toISOString() });
}

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    return diagnose(parseQuery(request, schema).agentIp);
  });
}

/** Forced re-check: drops the cached token and responses first. */
export function POST(request: Request) {
  return handle(async () => {
    await requireRole(["ADMIN"], request);
    const { agentIp } = await parseBody(request, schema);
    resetWazuhClient();
    return diagnose(agentIp);
  });
}
