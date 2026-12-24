"use client";

import { ArrowLeft, Check, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import {
  AlertDetailModal,
  MitreBadges,
  type AlertDetail,
} from "@/components/soc/alert-detail-modal";
import {
  useApi,
  useCurrentUser,
  type CurrentUser,
} from "@/components/soc/hooks";
import {
  errorMessage,
  formatDateTime,
  sendJson,
} from "@/components/soc/soc-utils";
import {
  EmptyState,
  ErrorBanner,
  inputClass,
  Loading,
  PageHeader,
  Panel,
  Select,
  SeverityBadge,
  StatusBadge,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";

interface AlertRow {
  id: string;
  ruleId: string | null;
  ruleLevel: number;
  ruleDescription: string;
  ruleGroups: string[];
  mitreIds: string[];
  agentName: string | null;
  agentIp: string | null;
  srcIp: string | null;
  filePath: string | null;
  severity: string;
  rawJson: Record<string, unknown> | null;
  aiSummary: string | null;
  occurredAt: string;
}
interface Run {
  id: string;
  provider: string;
  model: string;
  status: string;
  stepsJson: unknown;
  error: string | null;
  durationMs: number | null;
  startedAt: string;
}
interface Approval {
  id: string;
  actionType: string;
  targetLabel: string;
  reason: string;
  riskLevel: string;
  status: string;
  decisionNote: string | null;
  decidedAt: string | null;
  decidedBy: { name: string } | null;
  executionResult: { message?: string } | null;
}
interface SocCaseDetail {
  id: string;
  caseNumber: number;
  title: string;
  summary: string | null;
  status: string;
  severity: string;
  confidence: number | null;
  riskScore: number | null;
  mitreIds: string[];
  aiVerdict: string | null;
  createdAt: string;
  assignedToId: string | null;
  assignedTo: { name: string } | null;
  alerts: AlertRow[];
  runs: Run[];
  approvals: Approval[];
  device: {
    id: string;
    displayName: string;
    hostname: string;
    managementIp: string | null;
    status: string;
  } | null;
  asset: {
    assetTag: string;
    name: string;
    owner: { fullName?: string; name?: string } | null;
  } | null;
  ticket: {
    id: string;
    ticketNumber: number;
    title: string;
    status: string;
    priority: string;
  } | null;
  notes: { id: string; author: string; note: string; createdAt: string }[];
}

const STATUSES = [
  "OPEN",
  "INVESTIGATING",
  "CONTAINED",
  "RESOLVED",
  "CLOSED",
] as const;

function toDetail(alert: AlertRow): AlertDetail {
  const fullLog = alert.rawJson?.full_log;
  return {
    id: alert.id,
    title: alert.ruleDescription,
    severity: alert.severity,
    timestamp: alert.occurredAt,
    ruleId: alert.ruleId,
    ruleLevel: alert.ruleLevel,
    groups: alert.ruleGroups,
    mitreIds: alert.mitreIds,
    agent: alert.agentName,
    agentIp: alert.agentIp,
    srcIp: alert.srcIp,
    user: null,
    location: alert.filePath,
    fullLog:
      typeof fullLog === "string"
        ? fullLog
        : alert.rawJson
          ? JSON.stringify(alert.rawJson, null, 2)
          : null,
    aiSummary: alert.aiSummary,
  };
}

function steps(value: unknown): { step: string; detail: string }[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry: { step?: unknown; detail?: unknown }) => ({
    step: String(entry?.step ?? "step"),
    detail: typeof entry?.detail === "string" ? entry.detail : "",
  }));
}

export function CaseDetail({ caseId }: { caseId: string }) {
  const { data, error, reload } = useApi<SocCaseDetail>(
    `/api/soc/cases/${encodeURIComponent(caseId)}`,
  );
  const user = useCurrentUser();
  const [selected, setSelected] = useState<AlertRow | null>(null);
  const canAct = user?.role === "ADMIN" || user?.role === "SOC_ANALYST";

  return (
    <>
      <Link
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"
        href="/soc/cases"
      >
        <ArrowLeft size={15} /> All cases
      </Link>
      <ErrorBanner message={error} />
      {!data ? (
        !error && <Loading />
      ) : (
        <>
          <PageHeader
            description={`Opened ${formatDateTime(data.createdAt)}`}
            title={`#${data.caseNumber} ${data.title}`}
          >
            <SeverityBadge severity={data.severity} />
            <StatusBadge status={data.status} />
          </PageHeader>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-6">
              <Panel title="Summary">
                <p className="text-sm whitespace-pre-wrap">
                  {data.summary ?? "No summary recorded."}
                </p>
                <p className="mt-2 mb-2 text-xs text-muted-foreground">
                  {data.aiVerdict && `AI verdict: ${data.aiVerdict}. `}
                  {data.confidence !== null &&
                    `Confidence ${data.confidence}%. `}
                  {data.riskScore !== null &&
                    `Risk score ${data.riskScore}/100.`}
                </p>
                <MitreBadges ids={data.mitreIds} />
              </Panel>
              <ApprovalPanel
                approvals={data.approvals}
                canAct={canAct}
                onDecided={reload}
              />
              <Panel title="AI investigation timeline">
                {data.runs.length === 0 ? (
                  <EmptyState title="No investigation runs for this case" />
                ) : (
                  <ol className="space-y-4">
                    {data.runs.map((run) => (
                      <li
                        className="border-l-2 border-primary/40 pl-4"
                        key={run.id}
                      >
                        <p className="text-sm font-semibold">
                          {run.provider} · {run.model}{" "}
                          <span className="ml-1 text-xs text-muted-foreground">
                            {run.status}
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateTime(run.startedAt)}
                          {run.durationMs !== null &&
                            ` · ${(run.durationMs / 1000).toFixed(1)}s`}
                        </p>
                        {run.error && (
                          <p className="text-xs text-rose-300">{run.error}</p>
                        )}
                        <ul className="mt-2 space-y-1 text-sm">
                          {steps(run.stepsJson).map((s, index) => (
                            <li key={index}>
                              <span className="font-semibold capitalize">
                                {s.step}
                              </span>
                              <span className="text-muted-foreground">
                                {" "}
                                — {s.detail}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                )}
              </Panel>
              <Panel title={`Correlated alerts (${data.alerts.length})`}>
                {data.alerts.length === 0 ? (
                  <EmptyState title="No alerts linked" />
                ) : (
                  <ul className="divide-y">
                    {data.alerts.map((alert) => (
                      <li
                        className="flex flex-wrap items-center gap-3 py-2.5"
                        key={alert.id}
                      >
                        <SeverityBadge severity={alert.severity} />
                        <button
                          className="min-w-0 flex-1 text-left hover:text-primary"
                          onClick={() => setSelected(alert)}
                          type="button"
                        >
                          <span className="block truncate text-sm">
                            {alert.ruleDescription}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {alert.agentName ?? "unknown agent"} ·{" "}
                            {formatDateTime(alert.occurredAt)}
                          </span>
                        </button>
                        <MitreBadges ids={alert.mitreIds} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
            <div className="min-w-0 space-y-6">
              {canAct && user && (
                <CaseControls item={data} onSaved={reload} user={user} />
              )}
              {data.device && (
                <Panel title="Digital Twin device">
                  <Link
                    className="text-sm font-semibold text-primary hover:underline"
                    href={`/inventory/${data.device.id}`}
                  >
                    {data.device.displayName}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {data.device.hostname} ·{" "}
                    {data.device.managementIp ?? "no management IP"} ·{" "}
                    {data.device.status}
                  </p>
                </Panel>
              )}
              {data.asset && (
                <Panel title="ITAM asset">
                  <p className="text-sm font-semibold">{data.asset.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {data.asset.assetTag}
                    {data.asset.owner &&
                      ` · ${data.asset.owner.fullName ?? data.asset.owner.name ?? ""}`}
                  </p>
                </Panel>
              )}
              {data.ticket && (
                <Panel title="ITAM ticket">
                  <Link
                    className="text-sm font-semibold text-primary hover:underline"
                    href={`/tickets/${data.ticket.id}`}
                  >
                    #{data.ticket.ticketNumber} {data.ticket.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {data.ticket.status} · {data.ticket.priority}
                  </p>
                </Panel>
              )}
              <Panel title="Notes">
                {data.notes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No notes yet.</p>
                ) : (
                  <ul className="space-y-3 text-sm">
                    {data.notes.map((note) => (
                      <li key={note.id}>
                        <p className="whitespace-pre-wrap">{note.note}</p>
                        <p className="text-xs text-muted-foreground">
                          {note.author} · {formatDateTime(note.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </>
      )}
      {selected && (
        <AlertDetailModal
          alert={toDetail(selected)}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}

function ApprovalPanel({
  approvals,
  canAct,
  onDecided,
}: {
  approvals: Approval[];
  canAct: boolean;
  onDecided: () => void;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);

  async function decide(id: string, decision: "APPROVE" | "REJECT") {
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const { data } = await sendJson<{ executionResult: { message: string } }>(
        `/api/soc/approvals/${id}`,
        "POST",
        {
          decision,
          note: notes[id]?.trim() || undefined,
        },
      );
      setOutcome(data.executionResult.message);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      onDecided();
    }
  }

  return (
    <Panel
      description="Vigil never runs a response action without a person's decision."
      title="Human-in-the-loop approvals"
    >
      <ErrorBanner message={error} />
      {outcome && (
        <p className="mb-3 rounded-xl border p-3 text-sm" role="status">
          {outcome}
        </p>
      )}
      {approvals.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No actions have been proposed for this case.
        </p>
      ) : (
        <ul className="space-y-3">
          {approvals.map((approval) => (
            <li
              className={`rounded-xl border p-3 ${approval.status === "PENDING" ? "border-rose-500/50 bg-rose-500/5" : ""}`}
              key={approval.id}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">
                  {approval.actionType.replaceAll("_", " ")}
                </span>
                <span className="min-w-0 break-all">
                  {approval.targetLabel}
                </span>
                <SeverityBadge severity={approval.riskLevel} />
                <StatusBadge status={approval.status} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {approval.reason}
              </p>
              {approval.status === "PENDING" ? (
                canAct ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input
                      aria-label="Decision note"
                      className={`${inputClass} flex-1`}
                      maxLength={2000}
                      onChange={(e) =>
                        setNotes((n) => ({
                          ...n,
                          [approval.id]: e.target.value,
                        }))
                      }
                      placeholder="Decision note (optional)"
                      value={notes[approval.id] ?? ""}
                    />
                    <Button
                      disabled={busy}
                      onClick={() => void decide(approval.id, "APPROVE")}
                      size="sm"
                      type="button"
                    >
                      <Check size={15} /> Approve
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => void decide(approval.id, "REJECT")}
                      size="sm"
                      type="button"
                      variant="destructive"
                    >
                      <X size={15} /> Reject
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-amber-300">
                    An analyst or administrator must decide this action.
                  </p>
                )
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  {approval.decidedBy &&
                    `By ${approval.decidedBy.name} · ${formatDateTime(approval.decidedAt)}. `}
                  {approval.decisionNote && `“${approval.decisionNote}” `}
                  {approval.executionResult?.message}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CaseControls({
  item,
  user,
  onSaved,
}: {
  item: SocCaseDetail;
  user: CurrentUser;
  onSaved: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function update(body: object) {
    setBusy(true);
    setError(null);
    try {
      await sendJson(`/api/soc/cases/${item.id}`, "PATCH", body);
      setNote("");
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  // NEEDS_APPROVAL is set by the approval workflow, so it is shown but cannot be chosen.
  const options = [
    ...(item.status === "NEEDS_APPROVAL"
      ? [["NEEDS_APPROVAL", "Needs approval"] as const]
      : []),
    ...STATUSES.map(
      (s) => [s, s.charAt(0) + s.slice(1).toLowerCase()] as const,
    ),
  ];

  return (
    <Panel title="Status & assignment">
      <ErrorBanner message={error} />
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            label="Case status"
            onChange={(status) =>
              status !== "NEEDS_APPROVAL" && void update({ status })
            }
            options={options}
            value={item.status}
          />
        </div>
        <p className="text-sm">
          Assignee: <strong>{item.assignedTo?.name ?? "Unassigned"}</strong>
        </p>
        <div className="flex gap-2">
          {item.assignedToId !== user.id && (
            <Button
              disabled={busy}
              onClick={() => void update({ assignedToId: user.id })}
              size="sm"
              type="button"
              variant="outline"
            >
              Assign to me
            </Button>
          )}
          {item.assignedToId && (
            <Button
              disabled={busy}
              onClick={() => void update({ assignedToId: null })}
              size="sm"
              type="button"
              variant="ghost"
            >
              Unassign
            </Button>
          )}
        </div>
        <textarea
          aria-label="New note"
          className={`${inputClass} h-20 w-full py-2`}
          maxLength={4000}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add an investigation note"
          value={note}
        />
        <Button
          disabled={busy || !note.trim()}
          onClick={() => void update({ note })}
          size="sm"
          type="button"
        >
          Add note
        </Button>
      </div>
    </Panel>
  );
}
