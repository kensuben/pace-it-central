"use client";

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

import type { NodeMetrics } from "@/server/soc/metricsService";
import type { AgentMetrics } from "@/server/soc/syscollectorService";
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

const POLL_MS = 5000;
const MAX_POINTS = 60;

interface Sample {
  time: string;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
}

export function RealtimeCharts() {
  const { data, error } = useApi<{
    available: boolean;
    message?: string;
    agents: WazuhAgent[];
  }>("/api/soc/agents");
  const agents = data?.agents ?? [];
  const [picked, setPicked] = useState("");
  const agent = agents.find((a) => a.id === picked) ?? agents[0];

  return (
    <Panel
      actions={
        agents.length > 0 && (
          <Select
            label="Agent"
            onChange={setPicked}
            options={agents.map((a) => [a.id, `${a.name} (${a.id})`] as const)}
            value={agent!.id}
          />
        )
      }
      description="CPU, memory and disk utilisation, sampled every 5 seconds"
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
  const [source, setSource] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Refs, not state: these feed the next poll and must never restart the loop.
  const prevCpu = useRef<CpuSnapshot | null>(null);
  const useWazuh = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let disposed = false;
    let ticks = 0;

    const push = (values: Omit<Sample, "time">, from: string) => {
      setSource(from);
      setMessage(null);
      setSamples((previous) =>
        [
          ...previous,
          { time: new Date().toLocaleTimeString(), ...values },
        ].slice(-MAX_POINTS),
      );
    };

    const poll = async () => {
      controller = new AbortController();
      const { signal } = controller;
      try {
        // Retry Node Exporter once a minute after falling back.
        if (ticks++ % 12 === 0) useWazuh.current = false;
        if (!useWazuh.current && ip) {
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
              "Node Exporter",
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
          }>(`/api/soc/syscollector?agentId=${encodeURIComponent(agentId)}`, {
            signal,
          });
          const metrics = data.metrics[0];
          if (metrics && metrics.source !== "unavailable") {
            push(
              {
                cpu: metrics.cpu,
                memory: metrics.memory,
                disk: metrics.storage,
              },
              "Wazuh inventory",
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
      if (!disposed) timer = setTimeout(() => void poll(), POLL_MS);
    };

    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [agentId, ip]);

  return (
    <>
      <ErrorBanner message={message} />
      {samples.length === 0 ? (
        !message && <EmptyState title="Waiting for the first sample…" />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">Source: {source}</p>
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
                <Tooltip {...tooltipStyle} />
                <Legend />
                <Line
                  dataKey="cpu"
                  dot={false}
                  isAnimationActive={false}
                  name="CPU"
                  stroke="#0ea5e9"
                  strokeWidth={2}
                />
                <Line
                  dataKey="memory"
                  dot={false}
                  isAnimationActive={false}
                  name="Memory"
                  stroke="#8b5cf6"
                  strokeWidth={2}
                />
                <Line
                  dataKey="disk"
                  dot={false}
                  isAnimationActive={false}
                  name="Disk"
                  stroke="#f59e0b"
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </>
  );
}
