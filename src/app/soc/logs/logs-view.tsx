"use client";

import { Download, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { AiAnalysisPanel } from "@/components/soc/ai-analysis";
import { useApi, useDebounced } from "@/components/soc/hooks";
import {
  buildQuery,
  downloadCsv,
  formatDateTime,
} from "@/components/soc/soc-utils";
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  inputClass,
  Loading,
  Modal,
  PageHeader,
  Pagination,
  Panel,
  Select,
  Unavailable,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

import { TIME_OPTIONS } from "../alerts/alerts-view";

const LEVELS = [
  ["all", "All levels"],
  ["error", "Error"],
  ["warn", "Warning"],
  ["info", "Info"],
  ["debug", "Debug"],
] as const;
const AI_BATCH = 50;
const LIMIT = 100;

interface LogRow {
  id: string;
  timestamp: string | null;
  level: string;
  source: string;
  agent: string;
  srcIp: string | null;
  user: string | null;
  message: string;
  fullLog: string | null;
  ruleId: string;
  ruleLevel: number;
}

export interface LogsViewProps {
  initialAgentId?: string;
  initialAgentName?: string;
  initialLevel?: string;
  initialTimeRange?: string;
  initialSearch?: string;
}

export function LogsView({
  initialAgentId = "",
  initialAgentName = "",
  initialLevel = "all",
  initialTimeRange = "24h",
  initialSearch = "",
}: LogsViewProps = {}) {
  const validLevel = LEVELS.some(([key]) => key === initialLevel) ? initialLevel : "all";
  const validTime = TIME_OPTIONS.some(([key]) => key === initialTimeRange) ? initialTimeRange : "24h";
  const [level, setLevel] = useState(validLevel);
  const [source, setSource] = useState("all");
  const [timeRange, setTimeRange] = useState(validTime);
  const [agentId, setAgentId] = useState(initialAgentId);
  const [agentName, setAgentName] = useState(initialAgentName);
  const [search, setSearch] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [analysing, setAnalysing] = useState<LogRow[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const debounced = useDebounced(search.trim());
  const agents =
    useApi<{ agents: WazuhAgent[] }>("/api/soc/agents").data?.agents ?? [];

  const matchedAgentId =
    agentId || (agentName ? (agents.find((a) => a.name === agentName)?.id ?? "") : "");
  const queryAgentId = matchedAgentId || undefined;
  const queryAgentName = !matchedAgentId && agentName ? agentName : undefined;

  const { data, error, reload } = useApi<{
    available: boolean;
    message?: string;
    total: number;
    page?: number;
    limit?: number;
    sources: string[];
    logs: LogRow[];
  }>(
    `/api/soc/logs${buildQuery({
      level,
      source,
      timeRange,
      agentId: queryAgentId,
      agent: queryAgentName,
      search: debounced,
      page,
      limit: LIMIT,
    })}`,
  );

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(reload, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, reload]);

  const logs = data?.logs ?? [];
  // Keep the chosen source selectable even while a new result set is loading.
  const sources = [
    ...new Set([
      ...(data?.sources ?? []),
      ...(source === "all" ? [] : [source]),
    ]),
  ];

  const agentOptions: readonly (readonly [string, string])[] = [
    ["", "All agents"],
    ...agents.map((a) => [a.id, `${a.name} (#${a.id})`] as const),
    ...(agentId && !agents.some((a) => a.id === agentId)
      ? ([[agentId, `Agent #${agentId}`]] as const)
      : []),
    ...(agentName && !matchedAgentId
      ? ([[`name:${agentName}`, agentName]] as const)
      : []),
  ];
  const selectedAgentValue = matchedAgentId || (agentName ? `name:${agentName}` : "");

  return (
    <>
      <PageHeader description="Search Wazuh events" title="Event Explorer">
        <Button
          aria-pressed={autoRefresh}
          onClick={() => setAutoRefresh((v) => !v)}
          size="sm"
          type="button"
          variant={autoRefresh ? "default" : "outline"}
        >
          <RefreshCw className={autoRefresh ? "animate-spin" : undefined} size={14} />
          Auto 15s
        </Button>
        <Button onClick={reload} size="sm" type="button" variant="outline">
          Refresh
        </Button>
        <Button
          disabled={!logs.length}
          onClick={() => setAnalysing(logs.slice(0, AI_BATCH))}
          size="sm"
          type="button"
          variant="outline"
        >
          <Sparkles size={15} /> Analyze with AI
        </Button>
        <Button
          disabled={!logs.length}
          onClick={() =>
            downloadCsv(
              "soc-events.csv",
              [
                "Time",
                "Level",
                "Source",
                "Agent",
                "Source IP",
                "User",
                "Message",
                "Full log",
              ],
              logs.map((l) => [
                l.timestamp,
                l.level,
                l.source,
                l.agent,
                l.srcIp,
                l.user,
                l.message,
                l.fullLog,
              ]),
            )
          }
          size="sm"
          type="button"
        >
          <Download size={15} /> CSV
        </Button>
      </PageHeader>
      <Panel
        description={
          data
            ? `Showing ${logs.length} of ${data.total.toLocaleString()} matching events`
            : undefined
        }
        title="Events"
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            aria-label="Search events"
            className={`${inputClass} flex-1`}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search events…"
            value={search}
          />
          <Select
            label="Level"
            onChange={(value) => {
              setLevel(value);
              setPage(1);
            }}
            options={LEVELS}
            value={level}
          />
          <Select
            label="Source"
            onChange={(value) => {
              setSource(value);
              setPage(1);
            }}
            options={[
              ["all", "All sources"],
              ...sources.map((s) => [s, s] as const),
            ]}
            value={source}
          />
          <Select
            label="Time range"
            onChange={(value) => {
              setTimeRange(value);
              setPage(1);
            }}
            options={TIME_OPTIONS}
            value={timeRange}
          />
          <Select
            label="Agent"
            onChange={(value) => {
              if (value.startsWith("name:")) {
                setAgentId("");
                setAgentName(value.slice(5));
              } else {
                setAgentId(value);
                setAgentName("");
              }
              setPage(1);
            }}
            options={agentOptions}
            value={selectedAgentValue}
          />
        </div>
        <ErrorBanner message={error} />
        {data && !data.available && <Unavailable message={data.message} />}
        {!data ? (
          !error && <Loading />
        ) : logs.length === 0 ? (
          <EmptyState title="No events match these filters" />
        ) : (
          <DataTable headers={["Time", "Level", "Source", "Agent", "Message"]}>
            {logs.map((log) => (
              <tr key={log.id}>
                <td className="whitespace-nowrap">
                  {formatDateTime(log.timestamp)}
                </td>
                <td>
                  <Badge>{log.level}</Badge>
                </td>
                <td>{log.source}</td>
                <td>{log.agent}</td>
                <td className="max-w-md">
                  <button
                    aria-expanded={expanded === log.id}
                    className="text-left hover:text-primary"
                    onClick={() =>
                      setExpanded(expanded === log.id ? null : log.id)
                    }
                    type="button"
                  >
                    {log.message}
                  </button>
                  {expanded === log.id && (
                    <pre className="mt-2 rounded-lg border bg-background p-2 text-xs break-all whitespace-pre-wrap">
                      {log.fullLog ?? "No raw log."}
                    </pre>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
        <Pagination
          limit={LIMIT}
          onPage={setPage}
          page={page}
          total={data?.total ?? 0}
        />
      </Panel>
      {analysing && (
        <Modal
          onClose={() => setAnalysing(null)}
          title={`AI analysis of ${analysing.length} events`}
        >
          <AiAnalysisPanel request={{ type: "logs", logs: analysing }} />
        </Modal>
      )}
    </>
  );
}
