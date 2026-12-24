"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { SocAlert } from "@/server/soc/alertStreamService";

import { AiAnalysisPanel } from "./ai-analysis";
import { formatDateTime, mitreTechniqueUrl } from "./soc-utils";
import { Modal, SeverityBadge } from "./ui";

export interface AlertDetail {
  id: string;
  title: string;
  severity: string;
  timestamp: string | null;
  ruleId: string | null;
  ruleLevel: number;
  groups: string[];
  mitreIds: string[];
  agent: string | null;
  agentIp: string | null;
  srcIp: string | null;
  user: string | null;
  location: string | null;
  fullLog: string | null;
  aiSummary?: string | null;
}

export function fromSocAlert(alert: SocAlert): AlertDetail {
  return {
    id: alert.id,
    title: alert.rule.description,
    severity: alert.severity,
    timestamp: alert.timestamp,
    ruleId: alert.rule.id,
    ruleLevel: alert.rule.level,
    groups: alert.rule.groups,
    mitreIds: alert.rule.mitre.ids,
    agent: alert.agent.name,
    agentIp: alert.agent.ip,
    srcIp: alert.srcIp,
    user: alert.user,
    location: alert.location,
    fullLog: alert.fullLog,
  };
}

export function MitreBadges({ ids }: { ids: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => {
        const url = mitreTechniqueUrl(id);
        return url ? (
          <a
            className="rounded-md border border-violet-500/40 bg-violet-500/15 px-1.5 text-xs text-violet-200 hover:underline"
            href={url}
            key={id}
            rel="noreferrer noopener"
            target="_blank"
          >
            {id}
          </a>
        ) : null;
      })}
    </span>
  );
}

const TABS = ["Overview", "Full Log", "AI Analysis"] as const;

export function AlertDetailModal({
  alert,
  onClose,
}: {
  alert: AlertDetail;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const fields: [string, React.ReactNode][] = [
    ["Time", formatDateTime(alert.timestamp)],
    ["Severity", <SeverityBadge key="s" severity={alert.severity} />],
    ["Rule", `${alert.ruleId ?? "—"} (level ${alert.ruleLevel})`],
    [
      "Agent",
      `${alert.agent ?? "—"}${alert.agentIp ? ` (${alert.agentIp})` : ""}`,
    ],
    ["Source IP", alert.srcIp ?? "—"],
    ["User", alert.user ?? "—"],
    ["Location", alert.location ?? "—"],
    ["Groups", alert.groups.join(", ") || "—"],
    [
      "MITRE",
      alert.mitreIds.length ? (
        <MitreBadges ids={alert.mitreIds} key="m" />
      ) : (
        "—"
      ),
    ],
  ];

  return (
    <Modal onClose={onClose} title={alert.title}>
      <div className="mb-4 flex gap-1" role="tablist">
        {TABS.map((name) => (
          <Button
            aria-selected={tab === name}
            key={name}
            onClick={() => setTab(name)}
            role="tab"
            size="sm"
            type="button"
            variant={tab === name ? "default" : "ghost"}
          >
            {name}
          </Button>
        ))}
      </div>
      {tab === "Overview" && (
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
          {fields.map(([label, value]) => (
            <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
          {alert.aiSummary && (
            <div className="contents">
              <dt className="text-muted-foreground">Triage note</dt>
              <dd>{alert.aiSummary}</dd>
            </div>
          )}
        </dl>
      )}
      {tab === "Full Log" && (
        <pre className="overflow-x-auto rounded-xl border bg-background p-3 text-xs break-all whitespace-pre-wrap">
          {alert.fullLog ??
            "The source did not provide a raw log for this alert."}
        </pre>
      )}
      {/* Kept mounted so switching tabs does not discard an analysis. */}
      <div hidden={tab !== "AI Analysis"}>
        <AiAnalysisPanel request={{ type: "alert", data: { ...alert } }} />
      </div>
    </Modal>
  );
}
