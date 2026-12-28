import { AppShell } from "@/components/app-shell";

import { LogsView } from "./logs-view";

function firstParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export default async function SocLogsPage({
  searchParams,
}: {
  searchParams: Promise<{
    agent?: string | string[];
    agentId?: string | string[];
    level?: string | string[];
    timeRange?: string | string[];
    search?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const rawAgent = firstParam(params.agent);
  const rawAgentId = firstParam(params.agentId);
  const initialAgentId = rawAgentId || (/^\d{1,8}$/.test(rawAgent) ? rawAgent : "");
  const initialAgentName = !initialAgentId && rawAgent ? rawAgent : "";
  const initialLevel = firstParam(params.level) || "all";
  const initialTimeRange = firstParam(params.timeRange) || "24h";
  const initialSearch = firstParam(params.search);
  const key = [initialAgentId, initialAgentName, initialLevel, initialTimeRange, initialSearch].join("|");

  return (
    <AppShell>
      <LogsView
        initialAgentId={initialAgentId}
        initialAgentName={initialAgentName}
        initialLevel={initialLevel}
        initialSearch={initialSearch}
        initialTimeRange={initialTimeRange}
        key={key}
      />
    </AppShell>
  );
}
