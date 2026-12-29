"use client";

import Link from "next/link";
import { useState } from "react";

import { useApi, useDebounced } from "@/components/soc/hooks";
import { buildQuery, formatDateTime } from "@/components/soc/soc-utils";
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
  StatusBadge,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";

const TABS = [
  ["", "All"],
  ["NEEDS_APPROVAL", "Needs you"],
  ["INVESTIGATING", "Investigating"],
  ["OPEN", "Open"],
  ["RESOLVED", "Resolved"],
  ["CLOSED", "Closed"],
] as const;
const SEVERITIES = [
  ["", "All severities"],
  ["CRITICAL", "Critical"],
  ["HIGH", "High"],
  ["MEDIUM", "Medium"],
  ["LOW", "Low"],
] as const;
const LIMIT = 25;

interface CaseRow {
  id: string;
  caseNumber: number;
  title: string;
  status: string;
  severity: string;
  eventClass?: string;
  priority?: string | null;
  environmentalRisk?: string | null;
  riskLow?: number | null;
  riskHigh?: number | null;
  assetLinkStatus?: string | null;
  reviewDueAt?: string | null;
  createdAt: string;
  assignedTo: { name: string } | null;
  _count: { alerts: number; approvals: number };
}

function PriorityBadge({ priority }: { priority?: string | null }) {
  if (!priority) return <span className="text-xs text-muted-foreground">—</span>;
  const cls =
    priority === "P1"
      ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
      : priority === "P2"
        ? "border-orange-500/50 bg-orange-500/15 text-orange-300"
        : priority === "P3"
          ? "border-amber-500/45 bg-amber-500/12 text-amber-300"
          : "border-sky-500/40 bg-sky-500/12 text-sky-300";
  return <Badge className={cls}>{priority}</Badge>;
}

function EventClassLabel(raw?: string): string {
  if (raw === "VULNERABILITY") return "CVE";
  if (raw === "SECURITY_EVENT" || raw === "INCIDENT") return "Security";
  if (raw === "CONFIGURATION") return "Config";
  if (raw === "HEALTH") return "Health";
  return "Unknown";
}

export function CasesView({ initialStatus }: { initialStatus: string }) {
  const [status, setStatus] = useState(
    TABS.some(([key]) => key === initialStatus) ? initialStatus : "",
  );
  const [severity, setSeverity] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search.trim());
  const { data, meta, error } = useApi<CaseRow[]>(
    `/api/soc/cases${buildQuery({ status, severity, search: debounced, page, limit: LIMIT })}`,
    30_000,
  );
  const pending = Number(meta.pendingApprovals ?? 0);

  return (
    <>
      <PageHeader
        description="Investigations opened by Vigil and by analysts"
        title="Cases & Approvals"
      >
        {pending > 0 && (
          <Badge className="border-rose-500/50 bg-rose-500/15 text-rose-300">
            {pending} pending approvals
          </Badge>
        )}
      </PageHeader>
      <Panel title="Cases">
        <div className="mb-4 flex flex-wrap gap-2">
          {TABS.map(([key, label]) => (
            <Button
              aria-pressed={status === key}
              key={key}
              onClick={() => {
                setStatus(key);
                setPage(1);
              }}
              size="sm"
              type="button"
              variant={status === key ? "default" : "outline"}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          <input
            aria-label="Search cases"
            className={`${inputClass} flex-1`}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Search title, summary or #number"
            value={search}
          />
          <Select
            label="Severity"
            onChange={(value) => {
              setSeverity(value);
              setPage(1);
            }}
            options={SEVERITIES}
            value={severity}
          />
        </div>
        <ErrorBanner message={error} />
        {!data ? (
          !error && <Loading />
        ) : data.length === 0 ? (
          <EmptyState
            hint="Cases appear when the triage worker escalates an alert."
            title="No cases match"
          />
        ) : (
          <DataTable
            headers={[
              "Case",
              "Priority",
              "Source Sev",
              "Class",
              "Status",
              "Alerts",
              "Assignee",
              "SLA / Created",
            ]}
          >
            {data.map((item) => (
              <tr key={item.id}>
                <td>
                  <Link
                    className="font-semibold text-primary hover:underline"
                    href={`/soc/cases/${item.id}`}
                  >
                    #{item.caseNumber} {item.title}
                  </Link>
                  {item._count.approvals > 0 && (
                    <Badge className="ml-2 border-rose-500/50 text-rose-300">
                      {item._count.approvals} awaiting approval
                    </Badge>
                  )}
                  {item.assetLinkStatus && item.assetLinkStatus !== "LINKED_VERIFIED" && (
                    <Badge className="ml-2 border-amber-500/40 bg-amber-500/10 text-amber-300">
                      {item.assetLinkStatus === "CANDIDATE" ? "Candidate link" : "Unlinked"}
                    </Badge>
                  )}
                </td>
                <td>
                  <PriorityBadge priority={item.priority} />
                </td>
                <td>
                  <SeverityBadge severity={item.severity} />
                </td>
                <td>
                  <span className="text-xs text-muted-foreground">
                    {EventClassLabel(item.eventClass)}
                  </span>
                </td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td>{item._count.alerts}</td>
                <td>{item.assignedTo?.name ?? "Unassigned"}</td>
                <td className="whitespace-nowrap">
                  <span className="block">{formatDateTime(item.createdAt)}</span>
                  {item.reviewDueAt && item.status !== "CLOSED" && item.status !== "RESOLVED" && (
                    <span className="block text-[11px] text-muted-foreground">
                      Due {formatDateTime(item.reviewDueAt)}
                    </span>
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
          total={Number(meta.total ?? 0)}
        />
      </Panel>
    </>
  );
}
