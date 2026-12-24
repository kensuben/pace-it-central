"use client";

import { useState } from "react";

import { useCurrentUser } from "@/components/soc/hooks";
import { RealtimeCharts } from "@/components/soc/realtime-charts";
import {
  apiFetch,
  errorMessage,
  formatDateTime,
  sendJson,
} from "@/components/soc/soc-utils";
import { SystemDiagnostics } from "@/components/soc/system-diagnostics";
import {
  ErrorBanner,
  inputClass,
  PageHeader,
  Panel,
  SeverityBadge,
  Unavailable,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import { WebAnalysisTool } from "@/components/soc/web-analysis-tool";
import { isPrivateIpv4 } from "@/lib/security";
import type { SocAlert } from "@/server/soc/alertStreamService";
import type { WazuhAgent } from "@/server/soc/wazuhClient";

export function ToolsView() {
  return (
    <>
      <PageHeader
        description="Investigation and health utilities"
        title="SOC Tools"
      />
      <div className="space-y-6">
        <RealtimeCharts />
        <div className="grid gap-6 lg:grid-cols-2">
          <SystemDiagnostics />
          <PortScanner />
        </div>
        <AgentInspector />
        <WebAnalysisTool />
      </div>
    </>
  );
}

interface InspectorResult {
  available: boolean;
  message?: string;
  agents?: WazuhAgent[];
  alerts?: SocAlert[];
}

function AgentInspector() {
  const isAdmin = useCurrentUser()?.role === "ADMIN";
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<InspectorResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(body: object, done: (data: InspectorResult) => void) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      done(
        (
          await sendJson<InspectorResult>(
            "/api/soc/tools/inspector",
            "POST",
            body,
          )
        ).data,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const act = (action: "restart_agent" | "trigger_scan", agent: WazuhAgent) => {
    const verb =
      action === "restart_agent" ? "Restart" : "Start a file integrity scan on";
    if (!window.confirm(`${verb} ${agent.name} (${agent.id})?`)) return;
    void call({ action, agentId: agent.id }, () =>
      setStatus(`Request accepted for ${agent.name}.`),
    );
  };

  return (
    <Panel
      description="Find agents and pull the latest alerts"
      title="Agent inspector"
    >
      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void call({ action: "search_agents", query }, setResult);
        }}
      >
        <input
          aria-label="Agent name, ID or IP"
          className={`${inputClass} flex-1`}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Agent name, ID or IP"
          value={query}
        />
        <Button disabled={busy} size="sm" type="submit">
          Search agents
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            void call({ action: "get_alerts", limit: 20 }, setResult)
          }
          size="sm"
          type="button"
          variant="outline"
        >
          Latest alerts
        </Button>
      </form>
      <ErrorBanner message={error} />
      {status && (
        <p className="mb-3 text-sm text-emerald-300" role="status">
          {status}
        </p>
      )}
      {result && !result.available && <Unavailable message={result.message} />}
      {result?.agents && (
        <ul className="divide-y text-sm">
          {result.agents.length === 0 && (
            <li className="py-2 text-muted-foreground">No matching agents.</li>
          )}
          {result.agents.map((agent) => (
            <li
              className="flex flex-wrap items-center gap-3 py-2"
              key={agent.id}
            >
              <span className="min-w-0 flex-1">
                <strong>{agent.name}</strong>{" "}
                <span className="text-muted-foreground">
                  {agent.id} · {agent.ip ?? "no IP"} ·{" "}
                  {agent.status ?? "unknown"}
                </span>
              </span>
              {isAdmin && (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => act("restart_agent", agent)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Restart
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => act("trigger_scan", agent)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Scan
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {result?.alerts && (
        <ul className="divide-y text-sm">
          {result.alerts.length === 0 && (
            <li className="py-2 text-muted-foreground">
              No alerts in the last 24 hours.
            </li>
          )}
          {result.alerts.map((alert) => (
            <li className="flex items-center gap-3 py-2" key={alert.id}>
              <SeverityBadge severity={alert.severity} />
              <span className="min-w-0 flex-1 truncate">
                {alert.rule.description}
              </span>
              <span className="text-xs text-muted-foreground">
                {alert.agent.name} · {formatDateTime(alert.timestamp)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PortScanner() {
  const [host, setHost] = useState("");
  const [port, setPort] = useState("443");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function scan() {
    setError(null);
    setResult(null);
    if (!isPrivateIpv4(host.trim()))
      return setError("Enter a private IPv4 address.");
    setBusy(true);
    try {
      const { data } = await apiFetch<{
        host: string;
        port: number;
        open: boolean;
      }>(
        `/api/soc/tools/portscan?host=${encodeURIComponent(host.trim())}&port=${encodeURIComponent(port)}`,
      );
      setResult(
        `${data.host}:${data.port} is ${data.open ? "OPEN" : "closed or filtered"}.`,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      description="Single TCP port on a private IPv4 host (analysts and IT engineers)"
      title="Port scanner"
    >
      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void scan();
        }}
      >
        <input
          aria-label="Private IPv4 address"
          className={`${inputClass} flex-1`}
          onChange={(e) => setHost(e.target.value)}
          placeholder="Private IPv4 address"
          required
          value={host}
        />
        <input
          aria-label="Port"
          className={`${inputClass} w-24`}
          max={65535}
          min={1}
          onChange={(e) => setPort(e.target.value)}
          required
          type="number"
          value={port}
        />
        <Button disabled={busy} size="sm" type="submit">
          {busy ? "Checking…" : "Check port"}
        </Button>
      </form>
      <ErrorBanner message={error} />
      {result && (
        <p className="text-sm font-semibold" role="status">
          {result}
        </p>
      )}
    </Panel>
  );
}
