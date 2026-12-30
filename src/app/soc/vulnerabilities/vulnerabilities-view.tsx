"use client";

import { Download, Layers, List, Search, Wrench } from "lucide-react";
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
import { RemediationPanel } from "@/components/soc/remediation-panel";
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
  Modal,
  PageHeader,
  Pagination,
  Panel,
  Select,
  SeverityBadge,
  Unavailable,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { VulnerabilityPackageGroup, VulnerabilityResult, VulnViewMode } from "@/server/soc/vulnerabilityService";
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

type Response = Partial<VulnerabilityResult> &
  Pick<VulnerabilityResult, "items" | "total" | "stats"> & {
    available: boolean;
    message?: string;
  };

export function VulnerabilitiesView() {
  const [view, setView] = useState<VulnViewMode>("grouped");
  const [severity, setSeverity] = useState("");
  const [agentId, setAgentId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [fixing, setFixing] = useState<VulnerabilityPackageGroup | null>(null);
  const debounced = useDebounced(search.trim());
  const filters = { severity, agentId, search: debounced, view };
  const { data, error } = useApi<Response>(
    `/api/soc/vulnerabilities${buildQuery({ ...filters, page, limit: LIMIT })}`,
  );
  const agents =
    useApi<{ agents: WazuhAgent[] }>("/api/soc/agents").data?.agents ?? [];

  const slices = Object.entries(data?.stats ?? {}).map(([name, value]) => ({
    name,
    value,
  }));

  const topAgents =
    data?.topAgents && data.topAgents.length > 0
      ? data.topAgents.slice(0, 8)
      : (() => {
          const byAgent = new Map<string, number>();
          for (const item of data?.items ?? []) {
            const name = item.agentName ?? item.agentId ?? "unknown";
            byAgent.set(name, (byAgent.get(name) ?? 0) + 1);
          }
          return [...byAgent]
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 8);
        })();

  const reset = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  const groups = data?.groups ?? [];
  const hasExportableRows = view === "grouped" ? groups.length > 0 : Boolean(data?.items.length);

  const inspectPackage = (packageFamily: string, targetAgentId: string | null) => {
    setView("raw");
    setSearch(packageFamily === "linux-kernel" ? "linux-image-" : packageFamily);
    if (targetAgentId) setAgentId(targetAgentId);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        description="CVE findings deduplicated into actionable remediation packages"
        title="Vulnerabilities"
      >
        {data?.source && (
          <Badge>
            {data.source === "indexer"
              ? "Source: Wazuh Indexer"
              : "Source: Wazuh Manager API"}
          </Badge>
        )}
        <Button
          disabled={!hasExportableRows}
          onClick={() => {
            if (view === "grouped") {
              downloadCsv(
                "vulnerabilities-grouped.csv",
                [
                  "Package Family",
                  "Sub-packages",
                  "Version",
                  "Agent",
                  "Kernel Status",
                  "Highest Severity",
                  "Max CVSS",
                  "CVE Count",
                  "Sample CVEs",
                  "Recommended Action",
                ],
                groups.map((g) => [
                  g.packageFamily,
                  g.packageNames.join(", "),
                  g.packageVersion,
                  g.agentName ?? g.agentId,
                  g.isKernel ? (g.inactiveKernel ? "Inactive Kernel" : "Active Kernel") : "Package",
                  g.highestSeverity,
                  g.maxScore,
                  g.cveCount,
                  g.sampleCves.join(", "),
                  g.recommendedAction,
                ]),
              );
            } else {
              downloadCsv(
                "vulnerabilities.csv",
                [
                  "CVE",
                  "Severity",
                  "CVSS",
                  "Package",
                  "Version",
                  "Kernel Status",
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
                  v.isKernel ? (v.inactiveKernel ? "Inactive Kernel" : "Active Kernel") : "Package",
                  v.agentName ?? v.agentId,
                  v.detectedAt,
                  v.description,
                  v.reference,
                ]),
              );
            }
          }}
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
            description="Aggregated across all matching findings on the indexer"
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
      <Panel title={view === "grouped" ? "Remediation packages" : "Raw CVE findings"}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5">
            <Button
              onClick={() => {
                setView("grouped");
                setPage(1);
              }}
              size="sm"
              type="button"
              variant={view === "grouped" ? "default" : "ghost"}
            >
              <Layers size={14} /> Grouped by Package
            </Button>
            <Button
              onClick={() => {
                setView("raw");
                setPage(1);
              }}
              size="sm"
              type="button"
              variant={view === "raw" ? "default" : "ghost"}
            >
              <List size={14} /> Raw CVE List
            </Button>
          </div>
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

        {data && view === "grouped" && (data.totalGroups ?? 0) > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span>
              <strong className="text-foreground">{data.total.toLocaleString()}</strong> raw CVE findings collapsed into{" "}
              <strong className="text-foreground">{(data.totalGroups ?? 0).toLocaleString()}</strong> remediation packages
            </span>
            {(data.inactiveKernelCount ?? 0) > 0 && (
              <span className="font-medium text-amber-400">
                {data.inactiveKernelCount} inactive kernel package group(s) detected — safe to review for{" "}
                <code>apt autoremove --purge</code>
              </span>
            )}
          </div>
        )}

        {!data ? (
          !error && <Loading />
        ) : view === "grouped" ? (
          groups.length === 0 ? (
            <EmptyState title="No remediation packages to show" />
          ) : (
            <DataTable
              headers={[
                "Package family",
                "Severity",
                "Max CVSS",
                "CVEs",
                "Agent",
                "Detected",
                "Action",
              ]}
            >
              {groups.map((g) => (
                <tr key={g.key}>
                  <td className="max-w-md">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{g.packageFamily}</span>
                      {g.kernelRelease && (
                        <Badge>{g.kernelRelease}</Badge>
                      )}
                      {g.isKernel && g.inactiveKernel && (
                        <span className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                          Inactive kernel
                        </span>
                      )}
                      {g.isKernel && !g.inactiveKernel && g.runningKernel && (
                        <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                          Running kernel
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {g.packageNames.length > 1
                        ? `${g.packageNames.length} sub-packages (${g.packageNames.slice(0, 3).join(", ")}${g.packageNames.length > 3 ? "…" : ""})`
                        : g.packageVersion ?? "—"}
                    </div>
                    {g.sampleCves.length > 0 && (
                      <div className="mt-0.5 text-[11px] text-muted-foreground/80">
                        Top CVEs: {g.sampleCves.slice(0, 3).join(", ")}
                        {g.cveCount > 3 ? ` +${(g.cveCount - 3).toLocaleString()} more` : ""}
                      </div>
                    )}
                    {g.recommendedAction && (
                      <code className="mt-1 block truncate text-[11px] text-primary/90">
                        {g.recommendedAction}
                      </code>
                    )}
                  </td>
                  <td>
                    <SeverityBadge severity={g.highestSeverity} />
                  </td>
                  <td>{g.maxScore ?? "—"}</td>
                  <td>
                    <span className="inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
                      {g.cveCount.toLocaleString()}
                    </span>
                  </td>
                  <td>{g.agentName ?? g.agentId ?? "—"}</td>
                  <td className="whitespace-nowrap">
                    {formatDateTime(g.latestDetectedAt)}
                  </td>
                  <td>
                    <Button
                      onClick={() => inspectPackage(g.packageFamily, g.agentId)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Search size={13} /> Inspect CVEs
                    </Button>
                    <Button
                      className="mt-1"
                      onClick={() => setFixing(g)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <Wrench size={13} /> Suggest fix
                    </Button>
                  </td>
                </tr>
              ))}
            </DataTable>
          )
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{v.packageName ?? "—"}</span>
                      {v.inactiveKernel && (
                        <span className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                          Inactive kernel
                        </span>
                      )}
                    </div>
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
          total={view === "grouped" ? (data?.totalGroups ?? 0) : (data?.total ?? 0)}
        />
      </Panel>
      {fixing && (
        <Modal onClose={() => setFixing(null)} title={`Suggest fix: ${fixing.packageFamily}`}>
          <RemediationPanel
            request={{
              type: "vulnerability",
              packageFamily: fixing.packageFamily,
              packageNames: fixing.packageNames.slice(0, 50),
              packageVersion: fixing.packageVersion,
              isKernel: fixing.isKernel,
              inactiveKernel: fixing.inactiveKernel,
              runningKernel: fixing.runningKernel,
              agentName: fixing.agentName,
              severity: fixing.highestSeverity,
              maxScore: fixing.maxScore,
              cveCount: fixing.cveCount,
              cves: fixing.sampleCves.filter((cve) => /^CVE-\d{4}-\d{4,}$/i.test(cve)).slice(0, 20),
            }}
          />
        </Modal>
      )}
    </>
  );
}
