"use client";

import { Layers, Search, Server } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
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
import type { WazuhAgent, WazuhGroup } from "@/server/soc/wazuhClient";

import { tooltipStyle } from "./alert-trend-chart";
import { useApi } from "./hooks";
import {
  apiFetch,
  cpuPercent,
  errorMessage,
  type CpuSnapshot,
} from "./soc-utils";
import { EmptyState, ErrorBanner, inputClass, Panel, Select, Unavailable } from "./ui";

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

function statusDotClass(status?: string): string {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return "bg-emerald-400";
  if (s === "disconnected") return "bg-rose-400";
  if (s === "pending" || s === "never_connected") return "bg-amber-400";
  return "bg-slate-400";
}

function statusPillClass(status?: string): string {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return "border-emerald-400/30 bg-emerald-500/10 text-emerald-200";
  if (s === "disconnected") return "border-rose-400/30 bg-rose-500/10 text-rose-200";
  if (s === "pending" || s === "never_connected") return "border-amber-400/30 bg-amber-500/10 text-amber-200";
  return "border-border bg-white/[0.04] text-muted-foreground";
}

function agentGroups(agent: WazuhAgent): string[] {
  return agent.group && agent.group.length > 0 ? agent.group : ["default"];
}

export function RealtimeCharts() {
  const { data, error } = useApi<{
    available: boolean;
    message?: string;
    agents: WazuhAgent[];
    groups?: WazuhGroup[];
  }>("/api/soc/agents");
  const agents = useMemo(() => data?.agents ?? [], [data?.agents]);
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of data?.groups ?? []) {
      counts.set(g.name, 0);
    }
    for (const a of agents) {
      for (const name of agentGroups(a)) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    const entries = [...counts.entries()].map(([name, count]) => ({
      name,
      count:
        count > 0
          ? count
          : ((data?.groups ?? []).find((g) => g.name === name)?.count ?? 0),
    }));
    entries.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return entries;
  }, [agents, data?.groups]);

  const [activeGroup, setActiveGroup] = useState("all");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState("");

  const filteredAgents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (activeGroup !== "all" && !agentGroups(a).includes(activeGroup)) return false;
      if (!needle) return true;
      return [a.name, a.id, a.ip ?? "", a.os?.name ?? ""].some((field) =>
        field.toLowerCase().includes(needle),
      );
    });
  }, [agents, activeGroup, search]);

  const defaultAgent =
    agents.find((a) => a.id !== "000" && a.status === "active") ??
    agents.find((a) => a.id !== "000") ??
    agents[0];
  const agent = agents.find((a) => a.id === picked) ?? defaultAgent;
  const activeCount = agents.filter((a) => (a.status ?? "").toLowerCase() === "active").length;

  return (
    <Panel
      actions={
        agents.length > 0 && (
          <span className="rounded-md border border-border bg-white/[0.03] px-2.5 py-1 text-xs tabular-nums text-muted-foreground">
            <span className="font-semibold text-emerald-300">{activeCount}</span>/{agents.length} active
            {" · "}
            <span className="font-semibold text-foreground">{groups.length}</span> groups
          </span>
        )
      }
      description="CPU, memory and disk utilisation across live telemetry and collector history"
      title="Real-time metrics"
    >
      <ErrorBanner message={error} />
      {data && !data.available && <Unavailable message={data.message} />}
      {agent ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] xl:grid-cols-[minmax(0,1fr)_23rem]">
          {/* Left: Selected agent metrics & chart */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white/[0.02] px-3.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("h-2.5 w-2.5 shrink-0 rounded-full", statusDotClass(agent.status))}
                />
                <h3 className="truncate font-display text-base font-semibold text-foreground">
                  {agent.name}
                </h3>
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#59cbe8]">
                  #{agent.id}
                </span>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
                    statusPillClass(agent.status),
                  )}
                >
                  {(agent.status ?? "unknown").replace(/_/g, " ")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {agent.ip && <span className="font-mono text-foreground">{agent.ip}</span>}
                {agent.os?.name && <span>· {agent.os.name}</span>}
                {agentGroups(agent).map((g) => (
                  <span
                    className="rounded border border-[#59cbe8]/25 bg-[#0047af]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#cfe8ff]"
                    key={g}
                  >
                    {g}
                  </span>
                ))}
              </div>
            </div>
            {/* Remounting per agent resets the history and counter snapshots. */}
            <AgentChart agentId={agent.id} ip={agent.ip ?? ""} key={agent.id} />
          </div>

          {/* Right: Agent Groups & Agents selector sidebar */}
          <aside
            aria-label="Agent groups and agents"
            className="flex flex-col gap-3 rounded-xl border border-border bg-[#0b1524]/80 p-3.5"
          >
            {/* Group filter tabs */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Layers size={12} />
                  Agent Groups
                </span>
                <span className="tabular-nums">{groups.length}</span>
              </div>
              <div aria-label="Filter agents by group" className="flex flex-wrap gap-1.5" role="tablist">
                <button
                  aria-selected={activeGroup === "all"}
                  className={cn(
                    "cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                    activeGroup === "all"
                      ? "border-[#2885f1]/70 bg-[#0047af]/30 text-white"
                      : "border-border bg-white/[0.03] text-muted-foreground hover:border-white/20 hover:text-foreground",
                  )}
                  onClick={() => setActiveGroup("all")}
                  role="tab"
                  type="button"
                >
                  All <span className="ml-1 tabular-nums opacity-75">{agents.length}</span>
                </button>
                {groups.map((g) => {
                  const selected = activeGroup === g.name;
                  return (
                    <button
                      aria-selected={selected}
                      className={cn(
                        "cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                        selected
                          ? "border-[#2885f1]/70 bg-[#0047af]/30 text-white"
                          : "border-border bg-white/[0.03] text-muted-foreground hover:border-white/20 hover:text-foreground",
                      )}
                      key={g.name}
                      onClick={() => setActiveGroup(g.name)}
                      role="tab"
                      type="button"
                    >
                      {g.name} <span className="ml-1 tabular-nums opacity-75">{g.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Search input */}
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                size={13}
              />
              <input
                aria-label="Search agents by name, ID or IP"
                className={`${inputClass} h-9 w-full pl-8 text-xs`}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search agents by name, ID, IP…"
                type="search"
                value={search}
              />
            </div>

            {/* Agent list */}
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Server size={12} />
                Agents
              </span>
              <span className="tabular-nums">
                {filteredAgents.length}/{agents.length}
              </span>
            </div>

            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1 lg:max-h-[25rem]">
              {filteredAgents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-white/[0.02] px-3 py-5 text-center text-xs text-muted-foreground">
                  <p>No agents match the current filter.</p>
                  <button
                    className="mt-2 cursor-pointer font-medium text-[#59cbe8] hover:underline"
                    onClick={() => {
                      setActiveGroup("all");
                      setSearch("");
                    }}
                    type="button"
                  >
                    Reset filter
                  </button>
                </div>
              ) : (
                filteredAgents.map((item) => {
                  const isSelected = item.id === agent.id;
                  return (
                    <button
                      aria-pressed={isSelected}
                      className={cn(
                        "w-full cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors",
                        isSelected
                          ? "border-[#2885f1]/80 bg-[#0047af]/25 ring-1 ring-[#59cbe8]/30"
                          : "border-border bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.04]",
                      )}
                      key={item.id}
                      onClick={() => setPicked(item.id)}
                      type="button"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "h-2 w-2 shrink-0 rounded-full",
                              statusDotClass(item.status),
                            )}
                          />
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.name}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[#59cbe8]">
                          #{item.id}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4 text-[11px] text-muted-foreground">
                        {item.ip && <span className="font-mono">{item.ip}</span>}
                        {item.os?.name && (
                          <span className="truncate">· {item.os.name}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1 pl-4">
                        {agentGroups(item).map((g) => (
                          <span
                            className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground"
                            key={g}
                          >
                            {g}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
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

          <div className="h-72">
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
