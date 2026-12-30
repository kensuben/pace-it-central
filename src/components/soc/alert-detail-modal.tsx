"use client";

import { Ban, Copy, ExternalLink, FolderPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui/button";
import type { SocAlert } from "@/server/soc/alertStreamService";

import { AiAnalysisPanel } from "./ai-analysis";
import { useCurrentUser } from "./hooks";
import { RemediationPanel } from "./remediation-panel";
import { errorMessage, formatDateTime, mitreTechniqueUrl, sendJson } from "./soc-utils";
import { Select, SeverityBadge, SlideOverDrawer } from "./ui";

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
const SUPPRESS_TTL_OPTIONS = [
  ["24h", "24 hours"],
  ["7d", "7 days"],
  ["permanent", "Permanent"],
] as const;

function mapCaseSeverity(raw: string): "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" {
  const up = raw.toUpperCase();
  if (up === "CRITICAL") return "CRITICAL";
  if (up === "HIGH") return "HIGH";
  if (up === "MEDIUM") return "MEDIUM";
  return "LOW";
}

export function AlertDetailModal({
  alert,
  onClose,
}: {
  alert: AlertDetail;
  onClose: () => void;
}) {
  const toast = useToast();
  const user = useCurrentUser();
  const isAnalyst = user?.role === "ADMIN" || user?.role === "SOC_ANALYST";
  const isAdmin = user?.role === "ADMIN";
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [busy, setBusy] = useState(false);
  const [suppressOpen, setSuppressOpen] = useState(false);
  const [suppressTtl, setSuppressTtl] = useState("24h");

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value);
    toast.info(`Đã copy ${label}: ${value}`);
  };

  const promoteToCase = async () => {
    setBusy(true);
    try {
      const created = await sendJson<{ data?: { id?: string; caseNumber?: number }; id?: string; caseNumber?: number }>(
        "/api/soc/cases",
        "POST",
        {
          title: `${alert.title} on ${alert.agent ?? alert.srcIp ?? "unknown host"}`.slice(0, 200),
          summary: [
            `Promoted from Alert Explorer.`,
            alert.ruleId ? `Rule: ${alert.ruleId} (level ${alert.ruleLevel})` : null,
            alert.agent ? `Agent: ${alert.agent}` : null,
            alert.srcIp ? `Source IP: ${alert.srcIp}` : null,
            alert.fullLog ? `\n${alert.fullLog.slice(0, 1000)}` : null,
          ]
            .filter(Boolean)
            .join("\n"),
          severity: mapCaseSeverity(alert.severity),
        },
      );
      const caseObj = created.data ?? created;
      toast.success(
        `Đã tạo Case #${caseObj.caseNumber ?? ""}`.trim(),
        caseObj.id ? { href: `/soc/cases/${caseObj.id}`, label: "Mở Case" } : undefined,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const createSuppressionRule = async () => {
    if (!alert.ruleId && !alert.srcIp) {
      toast.error("Cảnh báo này không có Rule ID hoặc Source IP để tạo exclusion.");
      return;
    }
    setBusy(true);
    try {
      const code = `SUP-${(alert.ruleId ?? "IP").slice(0, 12)}-${Date.now().toString(36).toUpperCase()}`;
      const conditionsObj: Record<string, string[]> = {};
      if (alert.srcIp) conditionsObj.srcIps = [alert.srcIp];
      const wazuhRuleIds =
        alert.ruleId && /^\d{1,8}$/.test(alert.ruleId) ? [alert.ruleId] : [];
      if (wazuhRuleIds.length === 0 && !conditionsObj.srcIps) {
        toast.error("Rule ID không phải dạng số Wazuh hợp lệ và thiếu Source IP.");
        setBusy(false);
        return;
      }
      await sendJson("/api/soc/rules", "POST", {
        code,
        name: `Suppress ${alert.title}`.slice(0, 180),
        category: "suppression",
        severity: "low",
        description: `1-click suppression (${suppressTtl}) created from alert ${alert.id}${alert.agent ? ` on ${alert.agent}` : ""}.`,
        wazuhRuleIds,
        conditions: Object.keys(conditionsObj).length > 0 ? JSON.stringify(conditionsObj) : "1-click rule exclusion",
        action: "alert",
        isExclusion: true,
        enabled: true,
      });
      toast.success(`Đã tạo Exclusion Rule ${code}`, {
        href: "/soc/rules",
        label: "Xem Rules",
      });
      setSuppressOpen(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const fields: [string, React.ReactNode][] = [
    ["Time", formatDateTime(alert.timestamp)],
    ["Severity", <SeverityBadge key="s" severity={alert.severity} />],
    ["Rule", `${alert.ruleId ?? "—"} (level ${alert.ruleLevel})`],
    [
      "Agent",
      alert.agent ? (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span>
            {alert.agent}
            {alert.agentIp ? ` (${alert.agentIp})` : ""}
          </span>
          <Link
            className="inline-flex items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[11px] text-[#59cbe8] hover:bg-secondary"
            href={`/soc/logs?search=${encodeURIComponent(alert.agent)}`}
          >
            Logs <ExternalLink size={10} />
          </Link>
          <Link
            className="inline-flex items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[11px] text-[#59cbe8] hover:bg-secondary"
            href={`/soc/vulnerabilities?search=${encodeURIComponent(alert.agent)}`}
          >
            Vulns <ExternalLink size={10} />
          </Link>
        </span>
      ) : (
        "—"
      ),
    ],
    [
      "Source IP",
      alert.srcIp ? (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <code className="text-xs">{alert.srcIp}</code>
          <button
            className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => copyText(alert.srcIp!, "IP")}
            type="button"
          >
            <Copy size={10} /> Copy
          </button>
          <Link
            className="inline-flex items-center gap-0.5 rounded border border-border px-1.5 py-0.5 text-[11px] text-[#59cbe8] hover:bg-secondary"
            href={`/soc/logs?search=${encodeURIComponent(alert.srcIp)}`}
          >
            Pivot Logs <ExternalLink size={10} />
          </Link>
        </span>
      ) : (
        "—"
      ),
    ],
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
    <SlideOverDrawer
      onClose={onClose}
      subtitle={`Rule ${alert.ruleId ?? "—"} · Level ${alert.ruleLevel} · ${alert.agent ?? "unknown host"}`}
      title={alert.title}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="tablist">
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
        {isAnalyst && (
          <div className="flex flex-wrap gap-1.5">
            <Button disabled={busy} onClick={() => void promoteToCase()} size="sm" type="button" variant="outline">
              <FolderPlus size={14} /> Promote to Case
            </Button>
            {isAdmin && (
              <Button
                disabled={busy}
                onClick={() => setSuppressOpen((v) => !v)}
                size="sm"
                type="button"
                variant="outline"
              >
                <Ban size={14} /> Suppress
              </Button>
            )}
          </div>
        )}
      </div>

      {suppressOpen && isAdmin && (
        <div className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
          <p className="font-semibold text-amber-200">
            1-Click Exclusion Rule (pre-triage suppression)
          </p>
          <p className="mt-1 text-muted-foreground">
            Rule ID: <code>{alert.ruleId ?? "none"}</code>
            {alert.srcIp ? (
              <>
                {" · "}Source IP: <code>{alert.srcIp}</code>
              </>
            ) : null}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Select
              label="Suppression TTL"
              onChange={setSuppressTtl}
              options={SUPPRESS_TTL_OPTIONS}
              value={suppressTtl}
            />
            <Button disabled={busy} onClick={() => void createSuppressionRule()} size="sm" type="button">
              Tạo Exclusion Rule
            </Button>
            <Button onClick={() => setSuppressOpen(false)} size="sm" type="button" variant="ghost">
              Huỷ
            </Button>
          </div>
        </div>
      )}

      {tab === "Overview" && (
        <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-2.5 text-sm">
          {fields.map(([label, value]) => (
            <div className="contents" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
          {alert.aiSummary && (
            <div className="contents">
              <dt className="text-muted-foreground">Triage note</dt>
              <dd className="break-words">{alert.aiSummary}</dd>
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
      <div hidden={tab !== "AI Analysis"}>
        <div className="space-y-6">
          <AiAnalysisPanel request={{ type: "alert", data: { ...alert } }} />
          <RemediationPanel
            request={{
              type: "alert",
              title: alert.title.slice(0, 500),
              mitreIds: alert.mitreIds.slice(0, 20),
              data: { ...alert },
            }}
          />
        </div>
      </div>
    </SlideOverDrawer>
  );
}
