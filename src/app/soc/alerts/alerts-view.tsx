"use client";

import { Download } from "lucide-react";
import { useState } from "react";

import {
  AlertDetailModal,
  fromSocAlert,
} from "@/components/soc/alert-detail-modal";
import { useApi, useDebounced } from "@/components/soc/hooks";
import {
  buildQuery,
  downloadCsv,
  formatDateTime,
} from "@/components/soc/soc-utils";
import {
  DataTable,
  EmptyState,
  ErrorBanner,
  inputClass,
  Loading,
  PageHeader,
  Pagination,
  Panel,
  Select,
  SeverityBadge,
  Unavailable,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { SocAlert } from "@/server/soc/alertStreamService";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

export const TIME_OPTIONS = [
  ["15m", "Last 15 min"],
  ["1h", "Last hour"],
  ["6h", "Last 6 hours"],
  ["12h", "Last 12 hours"],
  ["24h", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;
const SEVERITIES = [
  ["", "All severities"],
  ["critical", "Critical"],
  ["high", "High"],
  ["medium", "Medium"],
  ["low", "Low"],
] as const;
const LIMIT = 50;

interface AlertsResponse {
  available: boolean;
  message?: string;
  source?: string;
  total: number;
  alerts: SocAlert[];
}

export function AlertsView({ initialTimeRange }: { initialTimeRange: string }) {
  const [filters, setFilters] = useState({
    severity: "",
    timeRange: TIME_OPTIONS.some(([key]) => key === initialTimeRange)
      ? initialTimeRange
      : "24h",
    agentId: "",
    ruleGroup: "",
    search: "",
  });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SocAlert | null>(null);
  const applied = useDebounced(filters);
  const { data, error, loading, reload } = useApi<AlertsResponse>(
    `/api/soc/alerts${buildQuery({ ...applied, page, limit: LIMIT })}`,
  );
  const agents =
    useApi<{ agents: WazuhAgent[] }>("/api/soc/agents").data?.agents ?? [];

  const update = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const exportCsv = () =>
    downloadCsv(
      "soc-alerts.csv",
      [
        "Time",
        "Severity",
        "Level",
        "Rule ID",
        "Description",
        "Agent",
        "Source IP",
        "User",
        "MITRE",
      ],
      (data?.alerts ?? []).map((a) => [
        a.timestamp,
        a.severity,
        a.rule.level,
        a.rule.id,
        a.rule.description,
        a.agent.name,
        a.srcIp,
        a.user,
        a.rule.mitre.ids.join(" "),
      ]),
    );

  return (
    <>
      <PageHeader
        description="Unified alert queue from Wazuh"
        title="Alert Queue"
      >
        <Button onClick={reload} size="sm" type="button" variant="outline">
          Refresh
        </Button>
        <Button
          disabled={!data?.alerts.length}
          onClick={exportCsv}
          size="sm"
          type="button"
        >
          <Download size={15} /> Export page CSV
        </Button>
      </PageHeader>
      <Panel
        description={
          data?.source === "manager-fallback"
            ? "Indexer unavailable: showing manager daemon events only (time filter not applied)."
            : undefined
        }
        title="Alerts"
      >
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            aria-label="Search alerts"
            className={`${inputClass} flex-1`}
            onChange={(e) => update({ search: e.target.value })}
            placeholder="Search description, log, agent…"
            value={filters.search}
          />
          <Select
            label="Severity"
            onChange={(severity) => update({ severity })}
            options={SEVERITIES}
            value={filters.severity}
          />
          <Select
            label="Time range"
            onChange={(timeRange) => update({ timeRange })}
            options={TIME_OPTIONS}
            value={filters.timeRange}
          />
          <Select
            label="Agent"
            onChange={(agentId) => update({ agentId })}
            options={[
              ["", "All agents"],
              ...agents.map((a) => [a.id, a.name] as const),
            ]}
            value={filters.agentId}
          />
          <input
            aria-label="Rule group"
            className={inputClass}
            onChange={(e) => update({ ruleGroup: e.target.value })}
            placeholder="Rule group"
            value={filters.ruleGroup}
          />
        </div>
        <ErrorBanner message={error} />
        {data && !data.available && <Unavailable message={data.message} />}
        {!data ? (
          !error && <Loading />
        ) : data.alerts.length === 0 ? (
          <EmptyState title="No alerts match these filters" />
        ) : (
          <div className={loading ? "opacity-60" : ""}>
            <DataTable
              headers={["Time", "Severity", "Rule", "Agent", "Source IP"]}
            >
              {data.alerts.map((alert) => (
                <tr key={alert.id}>
                  <td className="whitespace-nowrap">
                    {formatDateTime(alert.timestamp)}
                  </td>
                  <td>
                    <SeverityBadge severity={alert.severity} />
                  </td>
                  <td>
                    <button
                      className="text-left hover:text-primary hover:underline"
                      onClick={() => setSelected(alert)}
                      type="button"
                    >
                      {alert.rule.description}
                    </button>
                    <span className="block text-xs text-muted-foreground">
                      Rule {alert.rule.id} · level {alert.rule.level}
                    </span>
                  </td>
                  <td>{alert.agent.name}</td>
                  <td>{alert.srcIp ?? "—"}</td>
                </tr>
              ))}
            </DataTable>
          </div>
        )}
        <Pagination
          limit={LIMIT}
          onPage={setPage}
          page={page}
          total={data?.total ?? 0}
        />
      </Panel>
      {selected && (
        <AlertDetailModal
          alert={fromSocAlert(selected)}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
