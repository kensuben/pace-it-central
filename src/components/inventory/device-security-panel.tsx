"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DeviceSecuritySummary } from "@/server/soc/deviceReconciliationService";

type State =
  | { id: string; data: DeviceSecuritySummary; error: null }
  | { id: string; data: null; error: string };

const LINK = "font-semibold text-primary hover:underline";
const SEVERITIES = ["Critical", "High", "Medium", "Low"];

function UsageBar({ label, value }: { label: string; value: number | null | undefined }) {
  const known = value !== null && value !== undefined;
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span>{known ? `${value}%` : "No data"}</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
        {known && <div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />}
      </div>
    </div>
  );
}

export function DeviceSecurityPanel({ deviceInstanceId, hostname }: { deviceInstanceId: string; hostname: string }) {
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/soc/device-links?deviceInstanceId=${encodeURIComponent(deviceInstanceId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          data: DeviceSecuritySummary | null;
          errors?: { message: string }[];
        } | null;
        if (!response.ok || !body?.data) {
          throw new Error(body?.errors?.[0]?.message ?? `Request failed (HTTP ${response.status}).`);
        }
        setState({ id: deviceInstanceId, data: body.data, error: null });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setState({ id: deviceInstanceId, data: null, error: cause instanceof Error ? cause.message : "Request failed." });
      });
    return () => controller.abort();
  }, [deviceInstanceId]);

  // A result for a previously shown device is never rendered for this one.
  const current = state?.id === deviceInstanceId ? state : null;
  const data = current?.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Security (Wazuh)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {!current && <p className="text-muted-foreground">Loading security status…</p>}
        {current?.error && (
          <p className="text-destructive" role="alert">
            Security status unavailable: {current.error}
          </p>
        )}
        {data && !data.linked && (
          <div className="space-y-2">
            <p className="font-semibold">Not linked to Wazuh Agent</p>
            <p className="text-muted-foreground">
              {hostname} has no agent link. Open cases for this device: {data.openCases}.
            </p>
            <Link className={LINK} href="/soc/devices">
              Manage Device Links →
            </Link>
          </div>
        )}
        {data?.linked && (
          <>
            {data.wazuhError && (
              <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3" role="status">
                Live data unavailable: {data.wazuhError}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`rounded-full border px-3 py-1 font-semibold ${
                  data.agent.status === "active" ? "border-emerald-500/40 text-emerald-500" : "border-amber-500/40 text-amber-500"
                }`}
              >
                {data.agent.status ?? (data.cachedStatus ? `last known: ${data.cachedStatus}` : "status unknown")}
              </span>
              <span>
                Agent {data.agent.id} · {data.agent.name || "unnamed"} · {data.agent.ip ?? "no IP"}
              </span>
              <span className="rounded-full bg-secondary px-3 py-1 text-xs">Matched by {data.link.matchMethod}</span>
              {data.agent.os && <span className="text-muted-foreground">{data.agent.os}</span>}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <UsageBar label="CPU" value={data.metrics?.cpu} />
              <UsageBar label="RAM" value={data.metrics?.memory} />
              <UsageBar label="Disk" value={data.metrics?.storage} />
            </div>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">CVEs</dt>
                <dd>
                  {data.vulnerabilities
                    ? `${data.vulnerabilities.total} total · ${SEVERITIES.map(
                        (s) => `${s} ${data.vulnerabilities?.bySeverity[s] ?? "—"}`,
                      ).join(" · ")}`
                    : "No data"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Open SOC cases</dt>
                <dd>{data.openCases}</dd>
              </div>
            </dl>
            <div>
              <h3 className="font-semibold">Recent alerts</h3>
              {data.recentAlerts.length === 0 ? (
                <p className="mt-1 text-muted-foreground">No alerts recorded for this agent.</p>
              ) : (
                <ul className="mt-2 divide-y">
                  {data.recentAlerts.map((alert) => (
                    <li className="flex flex-wrap justify-between gap-2 py-2" key={alert.id}>
                      <span>
                        <span className="font-semibold">{alert.severity}</span> · {alert.ruleDescription}
                      </span>
                      <time className="text-muted-foreground" dateTime={alert.occurredAt}>
                        {new Date(alert.occurredAt).toLocaleString()}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-4">
              <Link className={LINK} href={`/soc/logs?agent=${encodeURIComponent(data.agent.id)}`}>
                View in SOC Alerts
              </Link>
              <Link className={LINK} href="/soc/cases">
                Open Cases
              </Link>
              <Link className={LINK} href="/soc/devices">
                Manage Device Links
              </Link>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
