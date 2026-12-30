import { z } from "zod";

import { getAllowedOrigin, getWazuhManagerHost } from "@/lib/env";
import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiSuccess } from "@/server/http/apiResponse";
import { checkIndexerHealth } from "@/server/soc/indexerClient";
import { getOptionalMetricsIngestToken } from "@/server/soc/metricsIngestService";
import {
  getWazuhManagerSettings,
  listAgents,
  listGroups,
  type WazuhAgent,
  wazuhFetch,
} from "@/server/soc/wazuhClient";

import { agentIdSchema, audit, groupIdSchema, handle, parseQuery, upstream } from "../system/_shared";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("restart"), agentId: agentIdSchema }),
  z.object({ action: z.literal("restart-all") }),
  z.object({ action: z.literal("assign-group"), agentId: agentIdSchema, groupId: groupIdSchema }),
  z.object({ action: z.literal("remove-group"), agentId: agentIdSchema, groupId: groupIdSchema }),
  z.object({ action: z.literal("delete"), agentId: agentIdSchema }),
]);

function summarize(agents: WazuhAgent[]) {
  const counts = { total: agents.length, active: 0, disconnected: 0, never_connected: 0, pending: 0 };
  for (const agent of agents) {
    const status = (agent.status ?? "").toLowerCase();
    if (status === "active") counts.active += 1;
    else if (status === "disconnected") counts.disconnected += 1;
    else if (status === "never_connected") counts.never_connected += 1;
    else if (status === "pending") counts.pending += 1;
  }
  return counts;
}

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireAuth(request);
    const { agentId } = parseQuery(request, z.object({ agentId: agentIdSchema.optional() }));
    const ingestToken = user.role === "ADMIN" ? getOptionalMetricsIngestToken() : null;
    const origin = ingestToken ? (getAllowedOrigin() ?? new URL(request.url).origin) : null;
    const metricsCollector =
      ingestToken && origin
        ? { ingestUrl: `${origin}/api/soc/metrics/ingest`, ingestToken }
        : null;
    const empty = {
      agents: [],
      groups: [],
      manager: null,
      indexer: { available: false },
      metricsCollector,
      summary: { total: 0, active: 0, disconnected: 0, never_connected: 0, pending: 0 },
    };

    return upstream(empty, async () => {
      const [agents, groups, infoResult, rootResult, indexer, settings] = await Promise.all([
        listAgents(agentId ? `agents_list=${agentId}` : "limit=500"),
        listGroups("limit=100").catch(() => []),
        wazuhFetch<{ data?: { affected_items?: Record<string, unknown>[] } }>("/manager/info").catch(() => null),
        wazuhFetch<{ data?: { api_version?: string; hostname?: string } }>("/").catch(() => null),
        checkIndexerHealth().catch(() => ({ available: false, message: "Indexer check failed." })),
        getWazuhManagerSettings().catch(() => null),
      ]);

      const info = infoResult?.data?.affected_items?.[0] ?? {};
      const rootVersion =
        typeof rootResult?.data?.api_version === "string"
          ? `v${rootResult.data.api_version.replace(/^v/i, "")}`
          : null;
      const managerHost =
        getWazuhManagerHost() ?? (settings?.url ? new URL(settings.url).hostname : null);

      return {
        agents,
        groups,
        manager: {
          version: typeof info.version === "string" ? info.version : rootVersion,
          hostname: typeof info.name === "string" ? info.name : (rootResult?.data?.hostname ?? null),
          type: typeof info.type === "string" ? info.type : null,
          status: typeof info.status === "string" ? info.status : "active",
          managerHost,
        },
        indexer,
        metricsCollector,
        summary: summarize(agents),
      };
    });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") {
      throw new AppError("INVALID_JSON", "The request body must be valid JSON.", 400);
    }
    // Preserve backward-compatible default action: "restart" when omitted.
    const parsed = actionSchema.parse({ action: raw.action ?? "restart", ...raw });

    switch (parsed.action) {
      case "restart": {
        await wazuhFetch(`/agents/${parsed.agentId}/restart`, { method: "PUT" });
        await audit(user, "soc.agent.restart", "WazuhAgent", parsed.agentId);
        return apiSuccess({ agentId: parsed.agentId, restarted: true });
      }
      case "restart-all": {
        await wazuhFetch("/agents/restart", { method: "PUT" });
        await audit(user, "soc.agent.restart_all", "WazuhAgent", "all");
        return apiSuccess({ restartedAll: true });
      }
      case "assign-group": {
        await wazuhFetch(`/agents/${parsed.agentId}/group/${encodeURIComponent(parsed.groupId)}`, {
          method: "PUT",
        });
        await audit(user, "soc.agent.group_assign", "WazuhAgent", parsed.agentId, {
          after: { groupId: parsed.groupId },
        });
        return apiSuccess({ agentId: parsed.agentId, groupId: parsed.groupId, assigned: true });
      }
      case "remove-group": {
        await wazuhFetch(`/agents/${parsed.agentId}/group/${encodeURIComponent(parsed.groupId)}`, {
          method: "DELETE",
        });
        await audit(user, "soc.agent.group_remove", "WazuhAgent", parsed.agentId, {
          before: { groupId: parsed.groupId },
        });
        return apiSuccess({ agentId: parsed.agentId, groupId: parsed.groupId, removed: true });
      }
      case "delete": {
        if (parsed.agentId === "000") {
          throw new AppError("PROTECTED_AGENT", "The Wazuh Manager node (000) cannot be deleted.", 400);
        }
        await wazuhFetch(
          `/agents?agents_list=${encodeURIComponent(parsed.agentId)}&status=all&older_than=0s`,
          { method: "DELETE" },
        );
        await audit(user, "soc.agent.delete", "WazuhAgent", parsed.agentId);
        return apiSuccess({ agentId: parsed.agentId, deleted: true });
      }
    }
  });
}
