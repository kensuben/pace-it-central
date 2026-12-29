"use client";

import {
  Activity,
  Bug,
  Download,
  FileSignature,
  Laptop,
  Printer,
  RefreshCw,
  ShieldAlert,
  Ticket,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { apiFetch, downloadCsv, errorMessage } from "@/components/soc/soc-utils";
import { ErrorBanner, PageHeader, Panel, Select } from "@/components/soc/ui";
import { Button, buttonVariants } from "@/components/ui/button";
import type {
  ExecutivePeriod,
  ExecutiveReport,
} from "@/server/reports/executiveReportService";

import {
  buildReport,
  type DateRange,
  type ReportType,
} from "./report-builders";

const RANGES = [
  ["24h", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;

const EXEC_PERIODS = [
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
] as const;

const REPORTS: { type: ReportType; title: string; description: string }[] = [
  {
    type: "summary",
    title: "Summary",
    description: "Alert-flow outcomes and footer counters",
  },
  {
    type: "alerts",
    title: "Alerts",
    description: "Wazuh alerts in the window (up to 5,000)",
  },
  { type: "cases", title: "Cases", description: "Cases opened in the window" },
  {
    type: "agents",
    title: "Agents",
    description: "Current Wazuh agent inventory",
  },
  {
    type: "rules",
    title: "Rules",
    description: "Current detection and exclusion rules",
  },
];

const QUICK: { label: string; type: ReportType; range: DateRange }[] = [
  { label: "Daily summary", type: "summary", range: "24h" },
  { label: "Weekly alerts", type: "alerts", range: "7d" },
  { label: "Monthly cases", type: "cases", range: "30d" },
];

type TabKey = "executive" | "csv";

function formatVnd(value: number | null | undefined): string {
  if (!value) return "0 ₫";
  return `${new Intl.NumberFormat("vi-VN").format(Math.round(value))} ₫`;
}

function formatPct(value: number | null): string {
  return value === null ? "N/A" : `${value.toFixed(1)}%`;
}

function humanizeLabel(value: string): string {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function KpiTile({
  label,
  value,
  hint,
  icon,
  tone = "blue",
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ReactNode;
  tone?: "blue" | "cyan" | "emerald" | "amber" | "rose";
}) {
  const accent = {
    blue: "text-[#59cbe8] border-[#2885f1]/30 bg-[#2885f1]/10",
    cyan: "text-[#59cbe8] border-[#59cbe8]/30 bg-[#59cbe8]/10",
    emerald: "text-emerald-300 border-emerald-500/30 bg-emerald-500/10",
    amber: "text-amber-300 border-amber-500/30 bg-amber-500/10",
    rose: "text-rose-300 border-rose-500/30 bg-rose-500/10",
  }[tone];

  return (
    <div className="print-card rounded-xl border border-border bg-card/80 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className={`grid size-7 place-items-center rounded-md border ${accent}`}>
          {icon}
        </span>
      </div>
      <p className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ProgressRow({
  label,
  count,
  total,
  barClass = "bg-[#2885f1]",
}: {
  label: string;
  count: number;
  total: number;
  barClass?: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((count / total) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="truncate text-foreground">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {count} ({pct}%)
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function ReportsView() {
  const [tab, setTab] = useState<TabKey>("executive");
  const [execPeriod, setExecPeriod] = useState<ExecutivePeriod>("30d");
  const [execReloadKey, setExecReloadKey] = useState(0);
  const [execReport, setExecReport] = useState<ExecutiveReport | null>(null);
  const [execLoading, setExecLoading] = useState(true);
  const [execError, setExecError] = useState<string | null>(null);

  const [range, setRange] = useState<DateRange>("7d");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const refreshExecutive = useCallback(() => {
    setExecLoading(true);
    setExecError(null);
    setExecReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<ExecutiveReport>(`/api/reports/executive?period=${execPeriod}`, {
      signal: controller.signal,
    })
      .then(({ data }) => {
        setExecReport(data);
        setExecError(null);
      })
      .catch((failure) => {
        if ((failure as { name?: string }).name !== "AbortError") {
          setExecError(errorMessage(failure));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setExecLoading(false);
      });
    return () => controller.abort();
  }, [execPeriod, execReloadKey]);

  async function run(type: ReportType, dateRange: DateRange) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const report = await buildReport(type, dateRange);
      downloadCsv(report.filename, report.headers, report.rows);
      setStatus(
        [`${report.filename}: ${report.rows.length} rows.`, report.note]
          .filter(Boolean)
          .join(" "),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const totalSpend = execReport
    ? execReport.itam.contracts.totalCostVnd + execReport.itam.licenses.totalCostVnd
    : 0;
  const critHighVulns = execReport
    ? execReport.soc.vulnerabilities.stats.Critical +
      execReport.soc.vulnerabilities.stats.High
    : 0;

  return (
    <>
      <div className="no-print">
        <PageHeader
          description="Unified SOC + ITAM executive reporting with PDF/Print and CSV exports"
          title="Reports"
        >
          {tab === "executive" ? (
            <>
              <Select
                label="Report period"
                onChange={(value) => {
                  setExecLoading(true);
                  setExecError(null);
                  setExecPeriod(value as ExecutivePeriod);
                }}
                options={EXEC_PERIODS}
                value={execPeriod}
              />
              <Button
                disabled={execLoading}
                onClick={refreshExecutive}
                size="sm"
                type="button"
                variant="outline"
              >
                <RefreshCw className={execLoading ? "animate-spin" : ""} size={14} />
                Refresh
              </Button>
              <a
                className={buttonVariants({ size: "sm", variant: "outline" })}
                download
                href={`/api/reports/executive?period=${execPeriod}&format=csv`}
              >
                <Download size={14} /> Export CSV
              </a>
              <Button
                disabled={!execReport}
                onClick={() => window.print()}
                size="sm"
                type="button"
              >
                <Printer size={14} /> Print / Save PDF
              </Button>
            </>
          ) : (
            <Select
              label="Date range"
              onChange={(value) => setRange(value as DateRange)}
              options={RANGES}
              value={range}
            />
          )}
        </PageHeader>

        <div className="mb-6 inline-flex rounded-xl border border-border bg-card/60 p-1">
          <button
            className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              tab === "executive"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setTab("executive")}
            type="button"
          >
            Executive Summary (SOC + ITAM)
          </button>
          <button
            className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              tab === "csv"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setTab("csv")}
            type="button"
          >
            SOC CSV Exports
          </button>
        </div>
      </div>

      {tab === "executive" ? (
        <div className="space-y-6">
          <div className="print-only mb-4 border-b-2 border-[#0c2340] pb-3">
            <h1 className="font-display text-2xl font-bold text-[#0c2340]">
              PACE IT Central — Executive Report (SOC &amp; ITAM)
            </h1>
            {execReport && (
              <p className="mt-1 text-xs text-slate-600">
                Period: Last {execReport.periodDays} days ({execReport.windowStart.slice(0, 10)} →{" "}
                {execReport.generatedAt.slice(0, 10)}) · Generated:{" "}
                {new Date(execReport.generatedAt).toLocaleString()}
              </p>
            )}
          </div>

          <ErrorBanner message={execError} />

          {execLoading && !execReport ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <div
                  className="h-24 animate-pulse rounded-xl border border-border bg-card/50"
                  key={index}
                />
              ))}
            </div>
          ) : execReport ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                <KpiTile
                  hint={`${execReport.soc.alerts.bySeverity.critical} crit · ${execReport.soc.alerts.bySeverity.high} high`}
                  icon={<ShieldAlert size={15} />}
                  label={`SOC Alerts (${execReport.period})`}
                  tone={execReport.soc.alerts.bySeverity.critical > 0 ? "rose" : "blue"}
                  value={execReport.soc.alerts.total}
                />
                <KpiTile
                  hint={`${execReport.soc.cases.pendingApprovals} pending approvals`}
                  icon={<Activity size={15} />}
                  label="Open Cases"
                  tone="amber"
                  value={execReport.soc.cases.openNow}
                />
                <KpiTile
                  hint={
                    execReport.soc.agents.available
                      ? `${execReport.soc.agents.total} total agents`
                      : "Manager offline"
                  }
                  icon={<Activity size={15} />}
                  label="Active Agents"
                  tone={execReport.soc.agents.available ? "emerald" : "rose"}
                  value={
                    execReport.soc.agents.available ? execReport.soc.agents.active : "N/A"
                  }
                />
                <KpiTile
                  hint={
                    execReport.soc.vulnerabilities.available
                      ? `${execReport.soc.vulnerabilities.total} total CVEs`
                      : "Indexer offline"
                  }
                  icon={<Bug size={15} />}
                  label="Crit / High CVEs"
                  tone={critHighVulns > 0 ? "rose" : "emerald"}
                  value={execReport.soc.vulnerabilities.available ? critHighVulns : "N/A"}
                />
                <KpiTile
                  hint={`${execReport.itam.assets.inUse} in use · ${execReport.itam.assets.unassigned} unassigned`}
                  icon={<Laptop size={15} />}
                  label="IT Assets"
                  tone="cyan"
                  value={execReport.itam.assets.total}
                />
                <KpiTile
                  hint={`${execReport.itam.contracts.expiring60d} contracts exp. ≤60d`}
                  icon={<FileSignature size={15} />}
                  label="Contract & License"
                  tone="blue"
                  value={formatVnd(totalSpend)}
                />
                <KpiTile
                  hint={`${execReport.itam.tickets.socAiCreatedInWindow} from SOC AI`}
                  icon={<Ticket size={15} />}
                  label="Open IT Tickets"
                  tone={execReport.itam.tickets.byPriority.CRITICAL > 0 ? "rose" : "amber"}
                  value={execReport.itam.tickets.openNow}
                />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="print-card">
                  <Panel title="SOC Security Posture">
                    <div className="space-y-4">
                      <div className="space-y-2.5">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Alerts by Severity ({execReport.period})
                        </p>
                        <ProgressRow
                          barClass="bg-rose-500"
                          count={execReport.soc.alerts.bySeverity.critical}
                          label="Critical"
                          total={execReport.soc.alerts.total}
                        />
                        <ProgressRow
                          barClass="bg-orange-500"
                          count={execReport.soc.alerts.bySeverity.high}
                          label="High"
                          total={execReport.soc.alerts.total}
                        />
                        <ProgressRow
                          barClass="bg-amber-400"
                          count={execReport.soc.alerts.bySeverity.medium}
                          label="Medium"
                          total={execReport.soc.alerts.total}
                        />
                        <ProgressRow
                          barClass="bg-sky-400"
                          count={execReport.soc.alerts.bySeverity.low}
                          label="Low"
                          total={execReport.soc.alerts.total}
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2 border-t border-border pt-3 text-center">
                        <div>
                          <p className="text-lg font-bold tabular-nums">
                            {execReport.soc.cases.createdInWindow}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Cases Created</p>
                        </div>
                        <div>
                          <p className="text-lg font-bold tabular-nums">
                            {execReport.soc.cases.resolvedInWindow}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Cases Resolved</p>
                        </div>
                        <div>
                          <p className="text-lg font-bold tabular-nums">
                            {execReport.soc.cases.pendingApprovals}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Pending Approvals</p>
                        </div>
                      </div>

                      {execReport.soc.alerts.byOutcome.length > 0 && (
                        <div className="border-t border-border pt-3">
                          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Triage Outcomes
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {execReport.soc.alerts.byOutcome.map((item) => (
                              <span
                                className="rounded-md border border-border bg-secondary/50 px-2.5 py-1 text-xs"
                                key={item.outcome}
                              >
                                {humanizeLabel(item.outcome)}:{" "}
                                <strong className="tabular-nums">{item.count}</strong>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </Panel>
                </div>

                <div className="print-card">
                  <Panel title="Top Vulnerabilities (CVEs)">
                    {!execReport.soc.vulnerabilities.available ? (
                      <p className="text-sm text-muted-foreground">
                        Wazuh Indexer vulnerability feed is currently unavailable
                        {execReport.soc.vulnerabilities.error
                          ? ` (${execReport.soc.vulnerabilities.error})`
                          : ""}
                        .
                      </p>
                    ) : execReport.soc.vulnerabilities.topCves.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No vulnerabilities reported by Wazuh Indexer.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-border text-muted-foreground">
                            <tr>
                              <th className="py-1.5 pr-3 font-medium">CVE</th>
                              <th className="py-1.5 pr-3 font-medium">Severity</th>
                              <th className="py-1.5 pr-3 font-medium">CVSS</th>
                              <th className="py-1.5 pr-3 font-medium">Package</th>
                              <th className="py-1.5 font-medium">Host</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {execReport.soc.vulnerabilities.topCves.map((item, idx) => (
                              <tr key={`${item.cve}-${idx}`}>
                                <td className="py-1.5 pr-3 font-mono">{item.cve}</td>
                                <td className="py-1.5 pr-3">{item.severity}</td>
                                <td className="py-1.5 pr-3 tabular-nums">
                                  {item.score ?? "—"}
                                </td>
                                <td className="py-1.5 pr-3">{item.packageName ?? "—"}</td>
                                <td className="py-1.5">{item.agentName ?? "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Panel>
                </div>
              </div>

              <div className="print-card">
                <Panel title="Wazuh Host Health & Telemetry">
                  {!execReport.soc.agents.available ? (
                    <p className="text-sm text-muted-foreground">
                      Wazuh Manager is currently unavailable
                      {execReport.soc.agents.error ? ` (${execReport.soc.agents.error})` : ""}.
                    </p>
                  ) : execReport.soc.agents.hostTelemetry.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No Wazuh agents enrolled.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-border text-muted-foreground">
                          <tr>
                            <th className="py-1.5 pr-3 font-medium">Agent</th>
                            <th className="py-1.5 pr-3 font-medium">Status</th>
                            <th className="py-1.5 pr-3 font-medium">CPU</th>
                            <th className="py-1.5 pr-3 font-medium">RAM</th>
                            <th className="py-1.5 pr-3 font-medium">Disk</th>
                            <th className="py-1.5 font-medium">Last sample</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                          {execReport.soc.agents.hostTelemetry.map((host) => (
                            <tr key={host.agentId}>
                              <td className="py-1.5 pr-3 font-medium">
                                {host.agentName}{" "}
                                <span className="font-mono text-muted-foreground">
                                  (#{host.agentId})
                                </span>
                              </td>
                              <td className="py-1.5 pr-3">{humanizeLabel(host.status)}</td>
                              <td className="py-1.5 pr-3 tabular-nums">{formatPct(host.cpu)}</td>
                              <td className="py-1.5 pr-3 tabular-nums">
                                {formatPct(host.memory)}
                              </td>
                              <td className="py-1.5 pr-3 tabular-nums">
                                {formatPct(host.storage)}
                              </td>
                              <td className="py-1.5 text-muted-foreground">
                                {host.sampledAt
                                  ? new Date(host.sampledAt).toLocaleString()
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="print-card">
                  <Panel title="IT Assets & CMDB Distribution">
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-center">
                        <div className="rounded-lg border border-border bg-secondary/40 p-2">
                          <p className="font-display text-lg font-bold tabular-nums">
                            {execReport.itam.assets.total}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Total Assets</p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/40 p-2">
                          <p className="font-display text-lg font-bold tabular-nums">
                            {execReport.itam.assets.linkedToDigitalTwin}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Linked Twin</p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/40 p-2">
                          <p className="font-display text-lg font-bold tabular-nums text-amber-300">
                            {execReport.itam.assets.warrantyExpiring60d}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Warranty ≤60d</p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/40 p-2">
                          <p className="font-display text-lg font-bold tabular-nums text-rose-300">
                            {execReport.itam.assets.warrantyExpired}
                          </p>
                          <p className="text-[11px] text-muted-foreground">Expired</p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Top Organization Units
                        </p>
                        {execReport.itam.assets.byOrgUnit.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No asset records yet.</p>
                        ) : (
                          execReport.itam.assets.byOrgUnit.map((item) => (
                            <ProgressRow
                              barClass="bg-[#59cbe8]"
                              count={item.count}
                              key={item.name}
                              label={item.name}
                              total={execReport.itam.assets.total}
                            />
                          ))
                        )}
                      </div>

                      <div className="flex items-center justify-between border-t border-border pt-3 text-xs">
                        <span className="text-muted-foreground">Total recorded asset value</span>
                        <strong className="font-display text-sm tabular-nums">
                          {formatVnd(execReport.itam.assets.totalValueVnd)}
                        </strong>
                      </div>
                    </div>
                  </Panel>
                </div>

                <div className="print-card">
                  <Panel title="Contracts, Licenses & IT Tickets">
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="rounded-lg border border-border bg-secondary/40 p-3">
                          <p className="text-muted-foreground">Contracts Value</p>
                          <p className="mt-1 font-display text-base font-bold tabular-nums">
                            {formatVnd(execReport.itam.contracts.totalCostVnd)}
                          </p>
                          <p className="mt-0.5 text-muted-foreground">
                            {execReport.itam.contracts.active} active ·{" "}
                            {execReport.itam.contracts.expired} expired
                          </p>
                        </div>
                        <div className="rounded-lg border border-border bg-secondary/40 p-3">
                          <p className="text-muted-foreground">License Spend &amp; Seats</p>
                          <p className="mt-1 font-display text-base font-bold tabular-nums">
                            {formatVnd(execReport.itam.licenses.totalCostVnd)}
                          </p>
                          <p className="mt-0.5 text-muted-foreground">
                            {execReport.itam.licenses.seatsUsed}/
                            {execReport.itam.licenses.seatsTotal} seats (
                            {execReport.itam.licenses.utilizationPct}%)
                          </p>
                        </div>
                      </div>

                      <div className="border-t border-border pt-3">
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Open IT Tickets by Priority ({execReport.itam.tickets.openNow})
                        </p>
                        <div className="grid grid-cols-4 gap-2 text-center text-xs">
                          <div className="rounded border border-border p-1.5">
                            <strong className="block text-sm text-rose-300 tabular-nums">
                              {execReport.itam.tickets.byPriority.CRITICAL}
                            </strong>
                            Critical
                          </div>
                          <div className="rounded border border-border p-1.5">
                            <strong className="block text-sm text-orange-300 tabular-nums">
                              {execReport.itam.tickets.byPriority.HIGH}
                            </strong>
                            High
                          </div>
                          <div className="rounded border border-border p-1.5">
                            <strong className="block text-sm text-amber-300 tabular-nums">
                              {execReport.itam.tickets.byPriority.MEDIUM}
                            </strong>
                            Medium
                          </div>
                          <div className="rounded border border-border p-1.5">
                            <strong className="block text-sm text-sky-300 tabular-nums">
                              {execReport.itam.tickets.byPriority.LOW}
                            </strong>
                            Low
                          </div>
                        </div>
                      </div>

                      {execReport.itam.contracts.attentionItems.length > 0 && (
                        <div className="border-t border-border pt-3">
                          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            Contracts Requiring Attention
                          </p>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-border text-muted-foreground">
                                <tr>
                                  <th className="py-1 pr-2 font-medium">Contract</th>
                                  <th className="py-1 pr-2 font-medium">Vendor</th>
                                  <th className="py-1 pr-2 font-medium">End Date</th>
                                  <th className="py-1 font-medium">State</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/60">
                                {execReport.itam.contracts.attentionItems.map((item) => (
                                  <tr key={item.contractNumber}>
                                    <td className="py-1 pr-2">{item.title}</td>
                                    <td className="py-1 pr-2 text-muted-foreground">
                                      {item.vendorName}
                                    </td>
                                    <td className="py-1 pr-2 tabular-nums">
                                      {item.endDate.slice(0, 10)}
                                    </td>
                                    <td className="py-1 font-medium">
                                      {item.state === "expired" ? "Expired" : "Expiring ≤60d"}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  </Panel>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <>
          <ErrorBanner message={error} />
          {status && (
            <p className="mb-4 rounded-xl border p-3 text-sm" role="status">
              {status}
            </p>
          )}
          <div className="space-y-6">
            <Panel title="Quick reports">
              <div className="flex flex-wrap gap-2">
                {QUICK.map((quick) => (
                  <Button
                    disabled={busy}
                    key={quick.label}
                    onClick={() => {
                      setRange(quick.range);
                      void run(quick.type, quick.range);
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {quick.label}
                  </Button>
                ))}
              </div>
            </Panel>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {REPORTS.map((report) => (
                <Panel key={report.type} title={report.title}>
                  <p className="mb-4 text-sm text-muted-foreground">
                    {report.description}
                  </p>
                  <Button
                    disabled={busy}
                    onClick={() => void run(report.type, range)}
                    size="sm"
                    type="button"
                  >
                    <Download size={15} /> Export CSV
                  </Button>
                </Panel>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
