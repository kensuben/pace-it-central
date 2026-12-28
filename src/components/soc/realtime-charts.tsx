"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@/lib/utils";
import type { NodeMetrics } from "@/server/soc/metricsService";
import type { AgentMetrics, MetricsHistoryPoint } from "@/server/soc/syscollectorService";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

import { tooltipStyle } from "./alert-trend-chart";
import { useApi } from "./hooks";
import {
  apiFetch,
  cpuPercent,
  errorMessage,
  type CpuSnapshot,
} from "./soc-utils";
import { EmptyState, ErrorBanner, Panel, Select, Unavailable } from "./ui";

const LIVE_POLL_MS = 5000;
const INDEXER_POLL_MS = 15_000;
const MAX_POINTS = 60;
const RANGE_OPTIONS = [
  ["15m", "15m"],
  ["1h", "1h"],
  ["6h", "6h"],
  ["24h", "24h"],
] as const;

type SourceKind = "node_exporter" | "collector" | "indexer" | "host" | "syscollector";

interface Sample {
  time: string;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
}

const SOURCE_LABELS: Record<SourceKind, string> = {
  node_exporter: "Node Exporter (live 5s)",
  collector: "PACE Metrics Collector (1m)",
  indexer: "PACE Metrics Collector (1m)",
  host: "Manager Host (live 5s)",
  syscollector: "Wazuh Syscollector (1h · RAM only)",
};

function valueColor(value: number | null): string {
  if (value === null) return "text-muted-foreground";
  if (value >= 95) return "text-rose-300";
  if (value >= 80) return "text-amber-300";
  return "text-foreground";
}

function formatChartTime(value?: string | null): string {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toLocaleTimeString();
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function RealtimeCharts() {
  const { data, error } = useApi<{
    available: boolean;
    message?: string;
    agents: WazuhAgent[];
  }>("/api/soc/agents");
  const agents = data?.agents ?? [];
  const [picked, setPicked] = useState("");
  const defaultAgent =
    agents.find((a) => a.id !== "000" && a.status === "active") ??
    agents.find((a) => a.id !== "000") ??
    agents[0];
  const agent = agents.find((a) => a.id === picked) ?? defaultAgent;

  return (
    <Panel
      actions={
        agents.length > 0 && (
          <Select
            label="Agent"
            onChange={setPicked}
            options={agents.map((a) => [a.id, `${a.name} (#${a.id})`] as const)}
            value={agent!.id}
          />
        )
      }
      description="CPU, memory and disk utilisation across live telemetry and collector history"
      title="Real-time metrics"
    >
      <ErrorBanner message={error} />
      {data && !data.available && <Unavailable message={data.message} />}
      {agent ? (
        // Remounting per agent resets the history and counter snapshots.
        <AgentChart agentId={agent.id} ip={agent.ip ?? ""} key={agent.id} />
      ) : (
        data && <EmptyState title="No Wazuh agents to monitor" />
      )}
    </Panel>
  );
}

function AgentChart({ agentId, ip }: { agentId: string; ip: string }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [sourceKind, setSourceKind] = useState<SourceKind | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [range, setRange] = useState<(typeof RANGE_OPTIONS)[number][0]>("1h");
  const [message, setMessage] = useState<string | null>(null);
  // Refs, not state: these feed the next poll and must never restart the loop.
  const prevCpu = useRef<CpuSnapshot | null>(null);
  const useWazuh = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let disposed = false;
    let ticks = 0;

    const canProbeNodeExporter = Boolean(ip && agentId !== "000" && ip !== "127.0.0.1");

    const push = (values: Omit<Sample, "time">, kind: SourceKind, timestamp?: string | null) => {
      const formatted = formatChartTime(timestamp);
      setSourceKind(kind);
      setLastUpdated(formatted);
      setMessage(null);
      setSamples((previous) =>
        [
          ...previous,
          { time: formatted, ...values },
        ].slice(-MAX_POINTS),
      );
    };

    const replaceHistory = (points: MetricsHistoryPoint[], kind: "collector" | "indexer" = "indexer") => {
      const mapped = points.map((p) => ({
        time: formatChartTime(p.timestamp),
        cpu: p.cpu,
        memory: p.memory,
        disk: p.storage,
      }));
      setSourceKind(kind);
      setLastUpdated(mapped.at(-1)?.time ?? null);
      setMessage(null);
      setSamples(mapped);
    };

    const poll = async () => {
      controller = new AbortController();
      const { signal } = controller;
      let nextDelayMs = LIVE_POLL_MS;
      try {
        // Retry Node Exporter once a minute after falling back.
        if (canProbeNodeExporter && ticks++ % 12 === 0) useWazuh.current = false;
        if (canProbeNodeExporter && !useWazuh.current) {
          const result = await apiFetch<{
            available: boolean;
            metrics: NodeMetrics | null;
          }>(`/api/soc/metrics?ip=${encodeURIComponent(ip)}`, { signal }).catch(
            (failure: unknown) => {
              if (signal.aborted) throw failure;
              return null;
            },
          );
          const metrics = result?.data.metrics;
          if (metrics) {
            const cpu = cpuPercent(prevCpu.current, metrics.cpu);
            prevCpu.current = metrics.cpu;
            push(
              {
                cpu,
                memory: metrics.memory?.percent ?? null,
                disk: metrics.disk?.percent ?? null,
              },
              "node_exporter",
            );
          } else {
            useWazuh.current = true;
          }
        } else {
          useWazuh.current = true;
        }
        if (useWazuh.current) {
          const { data } = await apiFetch<{
            available: boolean;
            message?: string;
            metrics: AgentMetrics[];
            history?: MetricsHistoryPoint[];
          }>(
            `/api/soc/syscollector?agentId=${encodeURIComponent(agentId)}&includeHistory=true&range=${encodeURIComponent(range)}`,
            { signal },
          );
          const metrics = data.metrics[0];
          const history = data.history ?? [];
          if (metrics?.source === "collector" || metrics?.source === "indexer") {
            const kind = metrics.source;
            nextDelayMs = INDEXER_POLL_MS;
            if (history.length > 0) {
              replaceHistory(history, kind);
            } else {
              push(
                { cpu: metrics.cpu, memory: metrics.memory, disk: metrics.storage },
                kind,
                metrics.timestamp,
              );
            }
          } else if (metrics?.source === "host") {
            push(
              { cpu: metrics.cpu, memory: metrics.memory, disk: metrics.storage },
              "host",
              metrics.timestamp,
            );
          } else if (metrics?.source === "syscollector") {
            push(
              { cpu: metrics.cpu, memory: metrics.memory, disk: metrics.storage },
              "syscollector",
              metrics.timestamp,
            );
          } else {
            setMessage(
              data.message ??
                "Neither Node Exporter nor Wazuh reports metrics for this agent.",
            );
          }
        }
      } catch (failure) {
        if (!signal.aborted) setMessage(errorMessage(failure));
      }
      if (!disposed) timer = setTimeout(() => void poll(), nextDelayMs);
    };

    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [agentId, ip, range]);

  const latest = samples.at(-1);

  return (
    <>
      <ErrorBanner message={message} />
      {samples.length === 0 ? (
        !message && <EmptyState title="Waiting for the first sample…" />
      ) : (
        <div className="space-y-3">
          {/* Source bar + Indexer history range selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-border bg-white/[0.04] px-2 py-0.5 text-foreground">
                Source: {sourceKind ? SOURCE_LABELS[sourceKind] : "—"}
              </span>
              {lastUpdated && <span>Last sample: {lastUpdated}</span>}
            </div>
            {(sourceKind === "collector" || sourceKind === "indexer") && (
              <Select
                label="Metrics range"
                onChange={(value) => setRange(value as (typeof RANGE_OPTIONS)[number][0])}
                options={RANGE_OPTIONS}
                value={range}
              />
            )}
          </div>

          {/* Compact live KPI cards */}
          <div className="grid grid-cols-3 gap-2.5">
            {(
              [
                ["CPU", latest?.cpu ?? null],
                ["Memory", latest?.memory ?? null],
                ["Disk", latest?.disk ?? null],
              ] as const
            ).map(([label, val]) => (
              <div
                className="rounded-lg border border-border bg-white/[0.02] px-3 py-2"
                key={label}
              >
                <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
                <p className={cn("mt-0.5 font-display text-xl font-semibold tabular-nums", valueColor(val))}>
                  {val === null ? "N/A" : `${val}%`}
                </p>
              </div>
            ))}
          </div>

          {sourceKind === "syscollector" && (
            <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
              Syscollector only reports <strong>RAM usage hourly</strong> (no CPU or Disk). To get 1-minute CPU, RAM, and Disk curves, run{" "}
              <Link className="font-semibold text-[#59cbe8] hover:underline" href="/soc/agents">
                Step 2 (PACE Host Metrics Collector)
              </Link>{" "}
              in <strong>Deploy Agent</strong> (or run Node Exporter on port 9100).
            </p>
          )}

          <div className="h-64">
            <ResponsiveContainer height="100%" width="100%">
              <LineChart data={samples}>
                <CartesianGrid
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="time"
                  fontSize={11}
                  minTickGap={40}
                  stroke="var(--muted-foreground)"
                />
                <YAxis
                  domain={[0, 100]}
                  fontSize={11}
                  stroke="var(--muted-foreground)"
                  unit="%"
                />
                <Tooltip
                  {...tooltipStyle}
                  formatter={(value) => (value == null ? "N/A" : `${String(value)}%`)}
                />
                <Legend />
                <Line
                  connectNulls
                  dataKey="cpu"
                  dot={samples.length <= 3}
                  isAnimationActive={false}
                  name="CPU"
                  stroke="#0ea5e9"
                  strokeWidth={2}
                />
                <Line
                  connectNulls
                  dataKey="memory"
                  dot={samples.length <= 3}
                  isAnimationActive={false}
                  name="Memory"
                  stroke="#8b5cf6"
                  strokeWidth={2}
                />
                <Line
                  connectNulls
                  dataKey="disk"
                  dot={samples.length <= 3}
                  isAnimationActive={false}
                  name="Disk"
                  stroke="#f59e0b"
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </>
  );
}
