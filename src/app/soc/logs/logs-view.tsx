"use client";

import { Download, Sparkles } from "lucide-react";
import { useState } from "react";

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

export function LogsView() {
  const [level, setLevel] = useState("all");
  const [source, setSource] = useState("all");
  const [timeRange, setTimeRange] = useState("24h");
  const [agent, setAgent] = useState("");
  const [search, setSearch] = useState("");
  const [analysing, setAnalysing] = useState<LogRow[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const debounced = useDebounced(search.trim());
  const { data, error, reload } = useApi<{
    available: boolean;
    message?: string;
    total: number;
    sources: string[];
    logs: LogRow[];
  }>(
    `/api/soc/logs${buildQuery({ level, source, timeRange, agent, search: debounced, limit: 200 })}`,
  );
  const agents =
    useApi<{ agents: WazuhAgent[] }>("/api/soc/agents").data?.agents ?? [];
  const logs = data?.logs ?? [];
  // Keep the chosen source selectable even while a new result set is loading.
  const sources = [
    ...new Set([
      ...(data?.sources ?? []),
      ...(source === "all" ? [] : [source]),
    ]),
  ];

  return (
    <>
      <PageHeader description="Search Wazuh events" title="Event Explorer">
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
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search events…"
            value={search}
          />
          <Select
            label="Level"
            onChange={setLevel}
            options={LEVELS}
            value={level}
          />
          <Select
            label="Source"
            onChange={setSource}
            options={[
              ["all", "All sources"],
              ...sources.map((s) => [s, s] as const),
            ]}
            value={source}
          />
          <Select
            label="Time range"
            onChange={setTimeRange}
            options={TIME_OPTIONS}
            value={timeRange}
          />
          <Select
            label="Agent"
            onChange={setAgent}
            options={[
              ["", "All agents"],
              ...agents.map((a) => [a.name, a.name] as const),
            ]}
            value={agent}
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
