// Report data collection. The date range is always an argument, never read from component state.
import { OUTCOME_KEYS, OUTCOME_META } from "@/components/soc/flow-layout";
import { apiFetch } from "@/components/soc/soc-utils";
import type { FlowStats } from "@/components/soc/vigil-flow-sankey";
import type { SocRule } from "@/generated/prisma/client";
import type { SocAlert } from "@/server/soc/alertStreamService";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

export type DateRange = "24h" | "7d" | "30d";
export type ReportType = "summary" | "alerts" | "agents" | "rules" | "cases";

export interface Report {
  filename: string;
  headers: string[];
  rows: unknown[][];
  note?: string;
}

const RANGE_MS: Record<DateRange, number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};
export const MAX_PAGES = 10;

interface CaseRow {
  caseNumber: number;
  title: string;
  severity: string;
  status: string;
  createdAt: string;
  assignedTo: { name: string } | null;
  _count: { alerts: number };
}

async function requireAvailable<
  T extends { available: boolean; message?: string },
>(url: string): Promise<T> {
  const { data } = await apiFetch<T>(url);
  // Never export an empty file that looks like "nothing happened".
  if (!data.available)
    throw new Error(data.message ?? "The data source is unavailable.");
  return data;
}

async function alertsReport(
  range: DateRange,
): Promise<Omit<Report, "filename">> {
  const alerts: SocAlert[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await requireAvailable<{
      available: boolean;
      message?: string;
      alerts: SocAlert[];
      total: number;
    }>(`/api/soc/alerts?timeRange=${range}&limit=500&page=${page}`);
    alerts.push(...data.alerts);
    total = data.total;
    if (data.alerts.length < 500) break;
  }
  return {
    headers: [
      "Time",
      "Severity",
      "Level",
      "Rule ID",
      "Description",
      "Agent",
      "Source IP",
      "User",
    ],
    rows: alerts.map((a) => [
      a.timestamp,
      a.severity,
      a.rule.level,
      a.rule.id,
      a.rule.description,
      a.agent.name,
      a.srcIp,
      a.user,
    ]),
    note:
      total > alerts.length
        ? `Newest ${alerts.length} of ${total} alerts exported.`
        : undefined,
  };
}

async function casesReport(
  range: DateRange,
  now: number,
): Promise<Omit<Report, "filename">> {
  const since = now - RANGE_MS[range];
  const rows: unknown[][] = [];
  let truncated = false;
  // Cases are returned newest first, so paging stops at the first one older than the window.
  for (let page = 1; page <= MAX_PAGES * 5; page++) {
    const { data } = await apiFetch<CaseRow[]>(
      `/api/soc/cases?limit=100&page=${page}`,
    );
    const inRange = data.filter((c) => Date.parse(c.createdAt) >= since);
    rows.push(
      ...inRange.map((c) => [
        c.caseNumber,
        c.title,
        c.severity,
        c.status,
        c.assignedTo?.name,
        c._count.alerts,
        c.createdAt,
      ]),
    );
    if (data.length < 100 || inRange.length < data.length) break;
    truncated = page === MAX_PAGES * 5;
  }
  return {
    headers: [
      "Case",
      "Title",
      "Severity",
      "Status",
      "Assignee",
      "Alerts",
      "Created",
    ],
    rows,
    note: truncated ? `Export stopped at ${rows.length} cases.` : undefined,
  };
}

async function summaryReport(
  range: DateRange,
): Promise<Omit<Report, "filename">> {
  const window = range === "24h" ? "today" : range;
  const { data } = await apiFetch<FlowStats>(`/api/soc/flow?range=${window}`);
  return {
    headers: ["Metric", "Value"],
    rows: [
      ["Window", window],
      ["Alerts in", data.totalAlertsIn],
      ...OUTCOME_KEYS.map((key) => [
        OUTCOME_META[key].label,
        data.outcomes[key],
      ]),
      ["Pending approvals (current)", data.openDecisionsCount],
      ["Tickets created", data.footer.ticketsCreated],
      ["Paused (current)", data.footer.paused],
      ["Stuck (current)", data.footer.stuck],
      ["Incidents", data.footer.incidents],
    ],
    note:
      range === "24h"
        ? "The summary counts alerts since midnight today."
        : undefined,
  };
}

async function agentsReport(): Promise<Omit<Report, "filename">> {
  const data = await requireAvailable<{
    available: boolean;
    message?: string;
    agents: WazuhAgent[];
  }>("/api/soc/agents");
  return {
    headers: ["ID", "Name", "IP", "Status", "OS", "Version", "Last keep-alive"],
    rows: data.agents.map((a) => [
      a.id,
      a.name,
      a.ip,
      a.status,
      [a.os?.name, a.os?.version].filter(Boolean).join(" "),
      a.version,
      a.lastKeepAlive,
    ]),
    note: "Agent inventory is a current snapshot; the date range does not apply.",
  };
}

async function rulesReport(): Promise<Omit<Report, "filename">> {
  const { data } = await apiFetch<{ rules: SocRule[] }>("/api/soc/rules");
  return {
    headers: [
      "Code",
      "Name",
      "Type",
      "Severity",
      "Enabled",
      "Wazuh IDs",
      "MITRE tactic",
      "Technique",
    ],
    rows: data.rules.map((r) => [
      r.code,
      r.name,
      r.isExclusion ? "Exclusion" : "Detection",
      r.severity,
      r.enabled ? "yes" : "no",
      r.wazuhRuleIds.join(" "),
      r.mitreTactic,
      r.mitreTechniqueId,
    ]),
    note: "Rules are a current snapshot; the date range does not apply.",
  };
}

export async function buildReport(
  type: ReportType,
  range: DateRange,
  now = Date.now(),
): Promise<Report> {
  const builders = {
    summary: () => summaryReport(range),
    alerts: () => alertsReport(range),
    cases: () => casesReport(range, now),
    agents: agentsReport,
    rules: rulesReport,
  };
  const timeBound = type !== "agents" && type !== "rules";
  const date = new Date(now).toISOString().slice(0, 10);
  return {
    filename: `soc-${type}${timeBound ? `-${range}` : ""}-${date}.csv`,
    ...(await builders[type]()),
  };
}
