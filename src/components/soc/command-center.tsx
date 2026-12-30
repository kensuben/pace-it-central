"use client";

import { Activity, AlertTriangle, CheckCircle2, Clock, Cpu, Database, Sparkles, XCircle } from "lucide-react";
import { useState } from "react";

import { AlertTrendChart } from "./alert-trend-chart";
import type { FlowRangeKey } from "./flow-layout";
import { GeoMap } from "./geo-map";
import { useApi } from "./hooks";
import { LiveAttackFeed } from "./live-attack-feed";
import { formatDateTime } from "./soc-utils";
import { PageHeader, StatTile } from "./ui";
import { VigilFlowSankey, type FlowStats } from "./vigil-flow-sankey";

interface SocHealth {
  wazuhManager: { available: boolean; version?: string; message?: string };
  wazuhIndexer: { available: boolean; status?: string; message?: string };
  triageWorker: { waitingQueue: number; lastPolledAt: string | null };
  metricsIngest: { lastSampleAt: string | null };
  llm: { configured: boolean; provider: string | null; model: string | null; autoTriage?: boolean };
  kpis: {
    mttaMinutes: number | null;
    mttrMinutes: number | null;
    slaBreachedCount: number;
    slaDueSoonCount: number;
    autoTriageRatePct: number;
    noiseReductionPct: number;
  };
}

function HealthPill({
  ok,
  label,
  detail,
  tooltip,
  icon: Icon,
}: {
  ok: boolean;
  label: string;
  detail: string;
  tooltip?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
        ok
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          : "border-rose-500/35 bg-rose-500/10 text-rose-200"
      }`}
      title={tooltip}
    >
      <Icon className="shrink-0 opacity-85" size={14} />
      <span className="font-semibold">{label}</span>
      <span className="truncate text-[11px] opacity-80">{detail}</span>
      {ok ? (
        <CheckCircle2 className="ml-auto shrink-0 text-emerald-400" size={13} />
      ) : (
        <XCircle className="ml-auto shrink-0 text-rose-400" size={13} />
      )}
    </div>
  );
}

export function CommandCenter() {
  const [range, setRange] = useState<FlowRangeKey>("today");
  const { data: stats, error } = useApi<FlowStats>(
    `/api/soc/flow?range=${range}`,
    30_000,
  );
  const { data: health } = useApi<SocHealth>("/api/soc/health", 45_000);
  const value = (n: number | undefined) =>
    n === undefined ? "—" : n.toLocaleString();

  return (
    <>
      <PageHeader
        description="Agentic AI triage with human-in-the-loop approvals"
        eyebrow="SOC Monitor"
        title="Vigil Command Center"
      />

      {/* SOC Pipeline Health Bar */}
      {health && (
        <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <HealthPill
            detail={health.wazuhManager.available ? health.wazuhManager.version ?? "OK" : (health.wazuhManager.message ?? "Down")}
            icon={Cpu}
            label="Manager"
            ok={health.wazuhManager.available}
            tooltip={health.wazuhManager.message}
          />
          <HealthPill
            detail={health.wazuhIndexer.available ? health.wazuhIndexer.status ?? "OK" : (health.wazuhIndexer.message ?? "Down")}
            icon={Database}
            label="Indexer"
            ok={health.wazuhIndexer.available}
            tooltip={health.wazuhIndexer.message}
          />
          <HealthPill
            detail={`Queue ${health.triageWorker.waitingQueue}`}
            icon={Activity}
            label="Triage"
            ok={Boolean(health.triageWorker.lastPolledAt)}
          />
          <HealthPill
            detail={health.metricsIngest.lastSampleAt ? formatDateTime(health.metricsIngest.lastSampleAt) : "No data"}
            icon={Clock}
            label="Metrics"
            ok={Boolean(health.metricsIngest.lastSampleAt)}
          />
          <HealthPill
            detail={
              health.llm.configured
                ? `${health.llm.provider} · ${health.llm.autoTriage === false ? "on-demand" : "auto"}`
                : "Rules only"
            }
            icon={Sparkles}
            label="LLM"
            ok={health.llm.configured}
            tooltip={
              health.llm.configured
                ? `Model: ${health.llm.model ?? "default"}${health.llm.autoTriage === false ? " (SOC_AUTO_TRIAGE_LLM=false: manual analysis only)" : ""}`
                : "No LLM configured; using deterministic rules only"
            }
          />
        </div>
      )}

      {/* Primary KPIs */}
      <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          hint="In the selected window"
          label="Alerts in"
          value={value(stats?.totalAlertsIn)}
        />
        <StatTile
          hint="In the selected window"
          label="Resolved automatically"
          tone="emerald"
          value={value(stats?.outcomes.RESOLVED_AUTO)}
        />
        <StatTile
          hint="Pending approvals, all time"
          href="/soc/cases?status=NEEDS_APPROVAL"
          label="Needs you"
          tone={stats && stats.openDecisionsCount > 0 ? "rose" : "blue"}
          value={value(stats?.openDecisionsCount)}
        />
        <StatTile
          hint="High and critical cases opened"
          href="/soc/cases"
          label="Incidents"
          tone="amber"
          value={value(stats?.footer.incidents)}
        />
      </div>

      {/* Operational Efficiency KPIs (30d) */}
      {health && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            hint="Mean time to triage (30d)"
            label="MTTA"
            tone="cyan"
            value={health.kpis.mttaMinutes !== null ? `${health.kpis.mttaMinutes}m` : "—"}
          />
          <StatTile
            hint="Mean time to resolve (30d)"
            label="MTTR"
            tone="cyan"
            value={health.kpis.mttrMinutes !== null ? `${health.kpis.mttrMinutes}m` : "—"}
          />
          <StatTile
            hint={`${health.kpis.slaDueSoonCount} due within 2h`}
            href="/soc/cases"
            icon={<AlertTriangle size={16} />}
            label="SLA Breached"
            tone={health.kpis.slaBreachedCount > 0 ? "rose" : "emerald"}
            value={health.kpis.slaBreachedCount}
          />
          <StatTile
            hint={`${health.kpis.noiseReductionPct}% noise / auto-resolved`}
            label="Auto-Triage Rate"
            tone="emerald"
            value={`${health.kpis.autoTriageRatePct}%`}
          />
        </div>
      )}

      <div className="space-y-6">
        <VigilFlowSankey
          error={error}
          onRangeChange={setRange}
          range={range}
          stats={stats}
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <AlertTrendChart />
          <LiveAttackFeed />
        </div>
        <GeoMap />
      </div>
    </>
  );
}
