"use client";

import { Check, CheckSquare, ClipboardCopy, FileText, Rows2, Rows3, ShieldAlert, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useToast } from "@/components/layout/toast-provider";
import { useApi, useCurrentUser, useDebounced } from "@/components/soc/hooks";
import { buildQuery, errorMessage, formatDateTime, sendJson } from "@/components/soc/soc-utils";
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
  SlideOverDrawer,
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

interface PendingApprovalRow {
  id: string;
  actionType: string;
  targetLabel: string;
  reason: string;
  riskLevel: string;
  createdAt: string;
  case: {
    id: string;
    caseNumber: number;
    title: string;
    severity: string;
    priority: string | null;
  };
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

function SlaBadge({ dueAt, status, nowMs }: { dueAt?: string | null; status: string; nowMs: number }) {
  if (!dueAt || status === "CLOSED" || status === "RESOLVED") return null;
  const diffMs = new Date(dueAt).getTime() - nowMs;
  if (Number.isNaN(diffMs)) return null;
  if (diffMs < 0) {
    const mins = Math.max(1, Math.round(Math.abs(diffMs) / 60_000));
    const text = mins >= 60 ? `${Math.round(mins / 60)}h overdue` : `${mins}m overdue`;
    return <Badge className="mt-1 border-rose-500/50 bg-rose-500/15 text-[10px] text-rose-300">SLA BREACHED · {text}</Badge>;
  }
  const hours = diffMs / 3_600_000;
  if (hours <= 2) {
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    return <Badge className="mt-1 border-amber-500/50 bg-amber-500/15 text-[10px] text-amber-300">Due in {mins}m</Badge>;
  }
  return <span className="block text-[11px] text-muted-foreground">SLA {Math.round(hours)}h left</span>;
}

export function CasesView({ initialStatus }: { initialStatus: string }) {
  const toast = useToast();
  const user = useCurrentUser();
  const canWrite = user?.role === "ADMIN" || user?.role === "SOC_ANALYST";

  const [status, setStatus] = useState(
    TABS.some(([key]) => key === initialStatus) ? initialStatus : "",
  );
  const [severity, setSeverity] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handoverMd, setHandoverMd] = useState<string | null>(null);
  const [handoverLoading, setHandoverLoading] = useState(false);
  const [nowMs] = useState(() => Date.now());

  const debounced = useDebounced(search.trim());
  const { data, meta, error, reload } = useApi<CaseRow[]>(
    `/api/soc/cases${buildQuery({ status, severity, search: debounced, page, limit: LIMIT })}`,
    30_000,
  );
  const approvalsApi = useApi<{ items: PendingApprovalRow[]; total: number }>(
    queueOpen ? "/api/soc/approvals" : null,
  );
  const pending = Number(meta.pendingApprovals ?? 0);

  const visibleIds = (data ?? []).map((item) => item.id);
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleAll = () => {
    setSelectedIds(allChecked ? [] : visibleIds);
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const runBulk = async (payload: { status?: string; assignedToId?: string | null }, label: string) => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await sendJson<{ updated?: number; skipped?: string[] }>(
        "/api/soc/cases/bulk",
        "POST",
        { caseIds: selectedIds, ...payload },
      );
      const updated = res.data?.updated ?? selectedIds.length;
      toast.success(`${label}: đã cập nhật ${updated} case`);
      setSelectedIds([]);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBulkBusy(false);
    }
  };

  const decideFromQueue = async (approvalId: string, decision: "APPROVE" | "REJECT") => {
    try {
      await sendJson(`/api/soc/approvals/${approvalId}`, "POST", { decision });
      toast.success(decision === "APPROVE" ? "Đã phê duyệt hành động" : "Đã từ chối hành động");
      approvalsApi.reload();
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const openHandover = async () => {
    setHandoverOpen(true);
    setHandoverLoading(true);
    try {
      const res = await fetch("/api/soc/handover?hours=24", { cache: "no-store" });
      const json = (await res.json()) as { data?: { markdown?: string } };
      setHandoverMd(json.data?.markdown ?? "No handover data available.");
    } catch (err) {
      toast.error(errorMessage(err));
      setHandoverMd("Không tải được báo cáo bàn giao ca.");
    } finally {
      setHandoverLoading(false);
    }
  };

  return (
    <>
      <PageHeader
        description="Investigations opened by Vigil and by analysts"
        title="Cases & Approvals"
      >
        <Button onClick={() => void openHandover()} size="sm" type="button" variant="outline">
          <FileText size={14} /> Shift Handover Brief
        </Button>
        <Button
          onClick={() => setQueueOpen(true)}
          size="sm"
          type="button"
          variant={pending > 0 ? "default" : "outline"}
        >
          <ShieldAlert size={14} />
          Approval Queue
          {pending > 0 && (
            <span className="ml-1 rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {pending}
            </span>
          )}
        </Button>
      </PageHeader>
      <Panel title="Cases">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {TABS.map(([key, label]) => (
              <Button
                aria-pressed={status === key}
                key={key}
                onClick={() => {
                  setStatus(key);
                  setPage(1);
                  setSelectedIds([]);
                }}
                size="sm"
                type="button"
                variant={status === key ? "default" : "outline"}
              >
                {label}
              </Button>
            ))}
          </div>
          <Button
            onClick={() => setDensity((d) => (d === "comfortable" ? "compact" : "comfortable"))}
            size="sm"
            type="button"
            variant="ghost"
          >
            {density === "compact" ? <Rows3 size={14} /> : <Rows2 size={14} />}
            {density === "compact" ? "Comfortable" : "Compact"}
          </Button>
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
            density={density}
            headers={[
              canWrite ? (
                <input
                  aria-label="Select all cases"
                  checked={allChecked}
                  className="size-4 cursor-pointer accent-primary"
                  key="sel"
                  onChange={toggleAll}
                  type="checkbox"
                />
              ) : null,
              "Case",
              "Priority",
              "Source Sev",
              "Class",
              "Status",
              "Alerts",
              "Assignee",
              "SLA / Created",
            ].filter(Boolean)}
          >
            {data.map((item) => {
              const checked = selectedIds.includes(item.id);
              return (
                <tr className={checked ? "bg-[#2885f1]/10" : undefined} key={item.id}>
                  {canWrite && (
                    <td className="w-10">
                      <input
                        aria-label={`Select case #${item.caseNumber}`}
                        checked={checked}
                        className="size-4 cursor-pointer accent-primary"
                        onChange={() => toggleOne(item.id)}
                        type="checkbox"
                      />
                    </td>
                  )}
                  <td className="min-w-64 max-w-md">
                    <Link
                      className="font-semibold text-primary hover:underline"
                      href={`/soc/cases/${item.id}`}
                    >
                      #{item.caseNumber} {item.title}
                    </Link>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {item._count.approvals > 0 && (
                        <Badge className="border-rose-500/50 text-rose-300">
                          {item._count.approvals} awaiting approval
                        </Badge>
                      )}
                      {item.assetLinkStatus && item.assetLinkStatus !== "LINKED_VERIFIED" && (
                        <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-300">
                          {item.assetLinkStatus === "CANDIDATE" ? "Candidate link" : "Unlinked"}
                        </Badge>
                      )}
                    </div>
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
                  <td>
                    <span className="block whitespace-nowrap">{formatDateTime(item.createdAt)}</span>
                    <SlaBadge dueAt={item.reviewDueAt} nowMs={nowMs} status={item.status} />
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
          total={Number(meta.total ?? 0)}
        />
      </Panel>

      {/* Floating Bulk Action Bar */}
      {canWrite && selectedIds.length > 0 && (
        <div className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#2885f1]/45 bg-popover/95 px-4 py-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.55)] backdrop-blur-md">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <CheckSquare className="text-[#59cbe8]" size={15} />
            {selectedIds.length} selected
          </span>
          <span className="h-4 w-px bg-border" />
          <Button
            disabled={bulkBusy}
            onClick={() => void runBulk({ assignedToId: user?.id }, "Assign to me")}
            size="sm"
            type="button"
            variant="outline"
          >
            Assign to me
          </Button>
          <Button
            disabled={bulkBusy}
            onClick={() => void runBulk({ status: "INVESTIGATING" }, "Mark Investigating")}
            size="sm"
            type="button"
            variant="outline"
          >
            Investigating
          </Button>
          <Button
            disabled={bulkBusy}
            onClick={() => void runBulk({ status: "RESOLVED" }, "Resolve")}
            size="sm"
            type="button"
            variant="outline"
          >
            Resolve
          </Button>
          <Button
            disabled={bulkBusy}
            onClick={() => void runBulk({ status: "CLOSED" }, "Close")}
            size="sm"
            type="button"
          >
            Close
          </Button>
          <Button onClick={() => setSelectedIds([])} size="sm" type="button" variant="ghost">
            <X size={14} />
          </Button>
        </div>
      )}

      {/* Pending Approvals Quick-Queue Drawer */}
      {queueOpen && (
        <SlideOverDrawer
          onClose={() => setQueueOpen(false)}
          subtitle="Approve or reject pending SOC actions without leaving the queue"
          title="Approval Quick-Queue"
        >
          {!approvalsApi.data ? (
            <Loading rows={4} />
          ) : approvalsApi.data.items.length === 0 ? (
            <EmptyState title="No pending approvals" hint="All human-in-the-loop actions are cleared." />
          ) : (
            <div className="space-y-3">
              {approvalsApi.data.items.map((item) => (
                <div className="rounded-xl border border-border bg-card/60 p-3.5" key={item.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge className="border-rose-500/40 bg-rose-500/15 text-rose-300">
                        {item.actionType.replaceAll("_", " ")}
                      </Badge>
                      <SeverityBadge severity={item.riskLevel} />
                    </div>
                    <span className="text-xs text-muted-foreground">{formatDateTime(item.createdAt)}</span>
                  </div>
                  <p className="mt-2 text-sm font-semibold text-foreground">
                    Target: <code>{item.targetLabel}</code>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                    <Link
                      className="text-xs font-medium text-[#59cbe8] hover:underline"
                      href={`/soc/cases/${item.case.id}`}
                    >
                      Case #{item.case.caseNumber}: {item.case.title.slice(0, 52)}
                    </Link>
                    {canWrite && (
                      <div className="flex gap-1.5">
                        <Button
                          onClick={() => void decideFromQueue(item.id, "APPROVE")}
                          size="sm"
                          type="button"
                        >
                          <Check size={13} /> Approve
                        </Button>
                        <Button
                          onClick={() => void decideFromQueue(item.id, "REJECT")}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          <X size={13} /> Reject
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SlideOverDrawer>
      )}

      {/* Shift Handover Brief Drawer */}
      {handoverOpen && (
        <SlideOverDrawer
          onClose={() => setHandoverOpen(false)}
          subtitle="Markdown summary of open P1/P2 cases, SLA breaches, and pending approvals (24h)"
          title="Shift Handover Brief"
        >
          {handoverLoading ? (
            <Loading rows={6} />
          ) : (
            <div className="space-y-3">
              <div className="flex justify-end">
                <Button
                  disabled={!handoverMd}
                  onClick={() => {
                    if (!handoverMd) return;
                    void navigator.clipboard?.writeText(handoverMd);
                    toast.success("Đã copy Shift Handover Brief (Markdown)");
                  }}
                  size="sm"
                  type="button"
                >
                  <ClipboardCopy size={14} /> Copy Markdown
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-border bg-background p-4 text-xs leading-relaxed whitespace-pre-wrap">
                {handoverMd}
              </pre>
            </div>
          )}
        </SlideOverDrawer>
      )}
    </>
  );
}
