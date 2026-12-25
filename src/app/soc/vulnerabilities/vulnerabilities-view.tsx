"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { tooltipStyle } from "@/components/soc/alert-trend-chart";
import { useApi, useDebounced } from "@/components/soc/hooks";
import {
  buildQuery,
  downloadCsv,
  formatDateTime,
  safeExternalUrl,
} from "@/components/soc/soc-utils";
import {
  Badge,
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
import type { VulnerabilityResult } from "@/server/soc/vulnerabilityService";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

const SEVERITIES = [
  ["", "All severities"],
  ["Critical", "Critical"],
  ["High", "High"],
  ["Medium", "Medium"],
  ["Low", "Low"],
] as const;
const COLORS: Record<string, string> = {
  Critical: "#f43f5e",
  High: "#f97316",
  Medium: "#f59e0b",
  Low: "#0ea5e9",
};
const LIMIT = 50;
const SAMPLE = 500;

type Response = Partial<VulnerabilityResult> &
  Pick<VulnerabilityResult, "items" | "total" | "stats"> & {
    available: boolean;
    message?: string;
  };

export function VulnerabilitiesView() {
  const [severity, setSeverity] = useState("");
  const [agentId, setAgentId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search.trim());
  const filters = { severity, agentId, search: debounced };
  const { data, error } = useApi<Response>(
    `/api/soc/vulnerabilities${buildQuery({ ...filters, page, limit: LIMIT })}`,
  );
  const sample = useApi<Response>(
    `/api/soc/vulnerabilities${buildQuery({ ...filters, limit: SAMPLE })}`,
  ).data;
  const agents =
    useApi<{ agents: WazuhAgent[] }>("/api/soc/agents").data?.agents ?? [];

  const slices = Object.entries(data?.stats ?? {}).map(([name, value]) => ({
    name,
    value,
  }));
  const byAgent = new Map<string, number>();
  for (const item of sample?.items ?? []) {
    const name = item.agentName ?? item.agentId ?? "unknown";
    byAgent.set(name, (byAgent.get(name) ?? 0) + 1);
  }
  const topAgents = [...byAgent]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const reset = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        description="CVE findings reported by Wazuh"
        title="Vulnerabilities"
      >
        {data?.source && (
          <Badge>
            {data.source === "indexer"
              ? "Source: Wazuh Indexer (4.8+)"
              : "Source: Wazuh Manager API"}
          </Badge>
        )}
        <Button
          disabled={!data?.items.length}
          onClick={() =>
            downloadCsv(
              "vulnerabilities.csv",
              [
                "CVE",
                "Severity",
                "CVSS",
                "Package",
                "Version",
                "Agent",
                "Detected",
                "Description",
                "Reference",
              ],
              (data?.items ?? []).map((v) => [
                v.cve,
                v.severity,
                v.score,
                v.packageName,
                v.packageVersion,
                v.agentName ?? v.agentId,
                v.detectedAt,
                v.description,
                v.reference,
              ]),
            )
          }
          size="sm"
          type="button"
        >
          <Download size={15} /> Export page CSV
        </Button>
      </PageHeader>
      <ErrorBanner message={error} />
      {data && !data.available && <Unavailable message={data.message} />}
      {slices.length > 0 && (
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <Panel title="By severity">
            <div className="h-64">
              <ResponsiveContainer height="100%" width="100%">
                <PieChart>
                  <Pie
                    data={slices}
                    dataKey="value"
                    innerRadius={50}
                    nameKey="name"
                    outerRadius={85}
                    stroke="var(--card)"
                    strokeWidth={2}
                  >
                    {slices.map((s) => (
                      <Cell fill={COLORS[s.name] ?? "#94a3b8"} key={s.name} />
                    ))}
                  </Pie>
                  <Tooltip {...tooltipStyle} />
                  <Legend
                    formatter={(name: string) =>
                      `${name} (${(data?.stats[name] ?? 0).toLocaleString()})`
                    }
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel
            description={`Among the first ${SAMPLE} matching findings, highest score first`}
            title="Top agents"
          >
            <div className="h-64">
              <ResponsiveContainer height="100%" width="100%">
                <BarChart data={topAgents} layout="vertical">
                  <XAxis
                    allowDecimals={false}
                    fontSize={12}
                    stroke="var(--muted-foreground)"
                    type="number"
                  />
                  <YAxis
                    dataKey="name"
                    fontSize={12}
                    stroke="var(--muted-foreground)"
                    type="category"
                    width={110}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                    {...tooltipStyle}
                  />
                  <Bar
                    dataKey="count"
                    fill="#0ea5e9"
                    name="Findings"
                    radius={[0, 4, 4, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>
      )}
      <Panel title="Findings">
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            aria-label="Search vulnerabilities"
            className={`${inputClass} flex-1`}
            onChange={(e) => reset(setSearch)(e.target.value)}
            placeholder="CVE, package, agent…"
            value={search}
          />
          <Select
            label="Severity"
            onChange={reset(setSeverity)}
            options={SEVERITIES}
            value={severity}
          />
          <Select
            label="Agent"
            onChange={reset(setAgentId)}
            options={[
              ["", "All agents"],
              ...agents.map((a) => [a.id, a.name] as const),
            ]}
            value={agentId}
          />
        </div>
        {!data ? (
          !error && <Loading />
        ) : data.items.length === 0 ? (
          <EmptyState title="No vulnerabilities to show" />
        ) : (
          <DataTable
            headers={[
              "CVE",
              "Severity",
              "CVSS",
              "Package",
              "Agent",
              "Detected",
            ]}
          >
            {data.items.map((v, index) => {
              const url = safeExternalUrl(v.reference?.split(",")[0]?.trim());
              return (
                <tr key={`${v.cve}-${v.agentId}-${v.packageName}-${index}`}>
                  <td className="max-w-sm">
                    {url ? (
                      <a
                        className="font-semibold text-primary hover:underline"
                        href={url}
                        rel="noreferrer noopener"
                        target="_blank"
                      >
                        {v.cve}
                      </a>
                    ) : (
                      <span className="font-semibold">{v.cve}</span>
                    )}
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {v.description}
                    </span>
                  </td>
                  <td>
                    <SeverityBadge severity={v.severity} />
                  </td>
                  <td>{v.score ?? "—"}</td>
                  <td>
                    {v.packageName ?? "—"}{" "}
                    <span className="text-xs text-muted-foreground">
                      {v.packageVersion}
                    </span>
                  </td>
                  <td>{v.agentName ?? v.agentId ?? "—"}</td>
                  <td className="whitespace-nowrap">
                    {formatDateTime(v.detectedAt)}
                  </td>
                </tr>
              );
            })}
          </DataTable>
        )}
        <Pagination
          limit={LIMIT}
          onPage={setPage}
          page={page}
          total={data?.total ?? 0}
        />
      </Panel>
    </>
  );
}
