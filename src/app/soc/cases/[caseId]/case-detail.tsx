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
  eventClass?: string;
  priority?: string | null;
  investigationPriority?: string | null;
  environmentalRisk?: string | null;
  riskLow?: number | null;
  riskHigh?: number | null;
  policyVersion?: string | null;
  assetLinkStatus?: string | null;
  assetLinkReason?: string | null;
  evidenceJson?: Array<{
    id: string;
    category: string;
    key: string;
    state: string;
    provider: string;
    ref: string;
    observedAt: string | null;
    confidence: string;
  }> | null;
  assessmentJson?: {
    decision?: string;
    confidence?: string;
    coveragePct?: number;
    riskLowExact?: number;
    riskHighExact?: number;
    remediationPriority?: string;
    investigationPriority?: string;
    reasonCodes?: string[];
    nextActions?: string[];
    readOnlyChecks?: string[];
    references?: string[];
    dimensions?: Record<string, { low: number; high: number; state: string; inferredProxy?: boolean; reason: string }>;
    vulnRollup?: {
      packageFamily: string;
      packageNames: string[];
      packageVersions: string[];
      isKernel: boolean;
      kernelRelease: string | null;
      inactiveKernel: boolean;
      totalCveCount: number;
      maxCvss: number | null;
      kevCveIds: string[];
      recommendedAction: string | null;
    };
  } | null;
  reviewDueAt?: string | null;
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
  blastRadius?: {
    linkedNeighbors: Array<{ id: string; displayName: string; hostname: string; managementIp: string | null }>;
    sameRackDevices: Array<{ id: string; displayName: string; hostname: string; managementIp: string | null }>;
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
            description={`Opened ${formatDateTime(data.createdAt)}${data.reviewDueAt ? ` · Review due ${formatDateTime(data.reviewDueAt)}` : ""}`}
            title={`#${data.caseNumber} ${data.title}`}
          >
            {data.priority && (
              <span
                className={`rounded-md border px-2.5 py-1 text-xs font-bold ${
                  data.priority === "P1"
                    ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                    : data.priority === "P2"
                      ? "border-orange-500/50 bg-orange-500/15 text-orange-300"
                      : "border-amber-500/45 bg-amber-500/12 text-amber-300"
                }`}
              >
                {data.priority} Priority
              </span>
            )}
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
                  {data.policyVersion && `Policy ${data.policyVersion} · `}
                  {data.eventClass && `Class: ${data.eventClass} · `}
                  {data.aiVerdict && `AI verdict: ${data.aiVerdict}. `}
                  {data.confidence !== null &&
                    `Confidence ${data.confidence}%. `}
                  {data.riskScore !== null &&
                    `Risk score ${data.riskScore}/100.`}
                </p>
                <MitreBadges ids={data.mitreIds} />
              </Panel>
              {data.assessmentJson && (
                <Panel
                  description="Source Wazuh level is kept separate from contextual priority (P1–P4). Unknown dimensions remain intervals."
                  title={`Context Risk & Decision Breakdown (${data.policyVersion ?? "v2.0"})`}
                >
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-border bg-secondary/35 p-2.5 text-xs">
                      <span className="text-muted-foreground">Environmental Risk</span>
                      <p className="mt-1 font-display text-base font-bold">
                        {data.environmentalRisk ?? "UNKNOWN"}
                      </p>
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        Range {data.assessmentJson.riskLowExact ?? data.riskLow ?? 0}–
                        {data.assessmentJson.riskHighExact ?? data.riskHigh ?? 100}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border bg-secondary/35 p-2.5 text-xs">
                      <span className="text-muted-foreground">Investigation / Rem.</span>
                      <p className="mt-1 font-display text-base font-bold">
                        {data.assessmentJson.investigationPriority ?? data.investigationPriority ?? "—"} /{" "}
                        {data.assessmentJson.remediationPriority ?? data.priority ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-secondary/35 p-2.5 text-xs">
                      <span className="text-muted-foreground">Decision</span>
                      <p className="mt-1 font-semibold">
                        {(data.assessmentJson.decision ?? "NEEDS_REVIEW").replaceAll("_", " ")}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-secondary/35 p-2.5 text-xs">
                      <span className="text-muted-foreground">Evidence Confidence</span>
                      <p className="mt-1 font-display text-base font-bold">
                        {data.assessmentJson.confidence ?? "LOW"}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          ({data.assessmentJson.coveragePct ?? 0}%)
                        </span>
                      </p>
                    </div>
                  </div>
                  {data.assessmentJson.dimensions && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                      {(["S", "X", "E", "B"] as const).map((key) => {
                        const dim = data.assessmentJson?.dimensions?.[key];
                        if (!dim) return null;
                        return (
                          <div className="rounded border border-border/70 p-2" key={key}>
                            <div className="flex justify-between font-semibold">
                              <span>{key}</span>
                              <span>{dim.low === dim.high ? dim.low : `${dim.low}–${dim.high}`}</span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {dim.state}
                              {dim.inferredProxy ? " (proxy)" : ""} · {dim.reason}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {(data.assessmentJson.reasonCodes?.length ?? 0) > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {data.assessmentJson.reasonCodes?.map((code) => (
                        <span
                          className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-200"
                          key={code}
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                  )}
                  {(data.assessmentJson.nextActions?.length ?? 0) > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold text-foreground">Next Actions</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                        {data.assessmentJson.nextActions?.map((action) => (
                          <li key={action}>{action}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(data.assessmentJson.readOnlyChecks?.length ?? 0) > 0 && (
                    <div className="mt-3 rounded-lg border border-border bg-[#0c1522] p-3">
                      <p className="mb-1.5 text-xs font-semibold text-[#59cbe8]">
                        Read-only diagnostic checks (manual admin use only — AI never executes)
                      </p>
                      <pre className="overflow-x-auto font-mono text-[11px] text-emerald-200">
                        {data.assessmentJson.readOnlyChecks?.join("\n")}
                      </pre>
                    </div>
                  )}
                </Panel>
              )}
              {Array.isArray(data.evidenceJson) && data.evidenceJson.length > 0 && (
                <Panel title={`Evidence & Provenance (${data.evidenceJson.length})`}>
                  <ul className="space-y-2 text-xs">
                    {data.evidenceJson.map((ev) => (
                      <li
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 p-2"
                        key={ev.id}
                      >
                        <div>
                          <span className="font-semibold">{ev.provider}</span>{" "}
                          <span className="font-mono text-muted-foreground">{ev.key}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            Ref: {ev.ref}
                            {ev.observedAt ? ` · ${formatDateTime(ev.observedAt)}` : ""}
                          </span>
                        </div>
                        <span
                          className={`rounded border px-2 py-0.5 font-semibold ${
                            ev.state === "VERIFIED"
                              ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-300"
                              : ev.state === "CONFLICT"
                                ? "border-rose-500/40 bg-rose-500/12 text-rose-300"
                                : "border-amber-500/40 bg-amber-500/12 text-amber-300"
                          }`}
                        >
                          {ev.state}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {(data.assessmentJson?.references?.length ?? 0) > 0 && (
                    <div className="mt-3 flex flex-wrap gap-3 text-xs">
                      {data.assessmentJson?.references?.map((url) => (
                        <a
                          className="text-[#59cbe8] hover:underline"
                          href={url}
                          key={url}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {url.includes("ubuntu.com") ? "Ubuntu Security Advisory ↗" : "NVD Record ↗"}
                        </a>
                      ))}
                    </div>
                  )}
                </Panel>
              )}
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
                          <span
                            className={`mr-1.5 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              run.provider === "RULES"
                                ? "border-sky-500/40 bg-sky-500/12 text-sky-300"
                                : "border-violet-500/40 bg-violet-500/12 text-violet-300"
                            }`}
                          >
                            {run.provider === "RULES" ? "RULES (Deterministic)" : "AI Assisted"}
                          </span>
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
              {data.assetLinkStatus && data.assetLinkStatus !== "LINKED_VERIFIED" && !data.device && (
                <Panel title="Asset identity resolution">
                  <p className="text-sm font-semibold text-amber-300">
                    {data.assetLinkStatus}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Reason: {data.assetLinkReason ?? "NO_CMDB_MAPPING"}. No automatic cross-asset link was applied.
                  </p>
                  <Link
                    className="mt-2 inline-block text-xs font-semibold text-[#59cbe8] hover:underline"
                    href="/soc/devices"
                  >
                    Link device in /soc/devices →
                  </Link>
                </Panel>
              )}
              {data.assessmentJson?.vulnRollup && (
                <Panel title={`Grouped Remediation Package (${data.assessmentJson.vulnRollup.packageFamily})`}>
                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-primary/15 px-2 py-0.5 font-semibold text-primary">
                        {data.assessmentJson.vulnRollup.totalCveCount} CVEs grouped
                      </span>
                      {data.assessmentJson.vulnRollup.maxCvss !== null && (
                        <span>Max CVSS: <strong>{data.assessmentJson.vulnRollup.maxCvss}</strong></span>
                      )}
                      {data.assessmentJson.vulnRollup.kevCveIds.length > 0 && (
                        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-300">
                          {data.assessmentJson.vulnRollup.kevCveIds.length} KEV
                        </span>
                      )}
                      {data.assessmentJson.vulnRollup.inactiveKernel && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-300">
                          Inactive kernel
                        </span>
                      )}
                    </div>
                    {data.assessmentJson.vulnRollup.packageNames.length > 0 && (
                      <p className="text-muted-foreground">
                        Packages: {data.assessmentJson.vulnRollup.packageNames.slice(0, 6).join(", ")}
                        {data.assessmentJson.vulnRollup.packageNames.length > 6 ? "…" : ""}
                      </p>
                    )}
                    {data.assessmentJson.vulnRollup.recommendedAction && (
                      <pre className="overflow-x-auto rounded-lg border border-border bg-[#0c1522] p-2.5 font-mono text-[11px] text-emerald-200">
                        {data.assessmentJson.vulnRollup.recommendedAction}
                      </pre>
                    )}
                  </div>
                </Panel>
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
              {data.blastRadius &&
                (data.blastRadius.linkedNeighbors.length > 0 ||
                  data.blastRadius.sameRackDevices.length > 0) && (
                  <Panel
                    description="Connected neighbors & co-located rack equipment from Digital Twin"
                    title="Infrastructure Blast Radius"
                  >
                    {data.blastRadius.linkedNeighbors.length > 0 && (
                      <div className="mb-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Directly Linked ({data.blastRadius.linkedNeighbors.length})
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs">
                          {data.blastRadius.linkedNeighbors.map((n) => (
                            <li key={n.id}>
                              <Link className="font-medium text-[#59cbe8] hover:underline" href={`/inventory/${n.id}`}>
                                {n.displayName}
                              </Link>
                              <span className="text-muted-foreground">
                                {" "}· {n.hostname}
                                {n.managementIp ? ` (${n.managementIp})` : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {data.blastRadius.sameRackDevices.length > 0 && (
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Same Rack ({data.blastRadius.sameRackDevices.length})
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs">
                          {data.blastRadius.sameRackDevices.map((d) => (
                            <li key={d.id}>
                              <Link className="font-medium text-[#59cbe8] hover:underline" href={`/inventory/${d.id}`}>
                                {d.displayName}
                              </Link>
                              <span className="text-muted-foreground"> · {d.hostname}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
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
        <div className="flex flex-wrap items-center gap-2">
          {(["P1", "P2", "P3", "P4"] as const)
            .filter((priority) => priority !== item.priority)
            .map((priority) => (
              <Button
                disabled={busy || !note.trim()}
                key={priority}
                onClick={() => void update({ priority, note })}
                size="sm"
                title="Write the reason in the note first"
                type="button"
                variant="outline"
              >
                Set {priority}
              </Button>
            ))}
        </div>
      </div>
    </Panel>
  );
}
