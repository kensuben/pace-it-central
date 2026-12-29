"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Network,
  RefreshCw,
  Terminal,
  Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { DiscoveryReconciliationResult } from "@/domain/discovery/reconciliation";
import { Button } from "@/components/ui/button";

interface DiscoveryRunSummary {
  id: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  errorCode: string | null;
  scope: {
    id: string;
    name: string;
    mode: "MOCK" | "LIVE";
    networkDomain: string;
    cidrs: string[];
    collectorId: string;
  };
  snapshot: {
    deviceCount: number;
    linkCount: number;
    contentHash: string;
  } | null;
}

interface ScenarioDiscoveryPayload {
  scenarioId: string;
  latestRun: DiscoveryRunSummary | null;
  reconciliation: DiscoveryReconciliationResult | null;
  recentRuns: DiscoveryRunSummary[];
}

type PanelTab = "shadow" | "missing" | "matched" | "collector";

export function DiscoveryReconciliationPanel({
  scenarioId,
}: Readonly<{ scenarioId: string }>) {
  const [expanded, setExpanded] = useState(true);
  const [tab, setTab] = useState<PanelTab>("shadow");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<ScenarioDiscoveryPayload | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/scenarios/${encodeURIComponent(scenarioId)}/discovery`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          data?: ScenarioDiscoveryPayload;
          errors?: { message?: string }[];
        } | null;
        if (!response.ok || !body?.data) {
          throw new Error(
            body?.errors?.[0]?.message ?? "Could not load LAN discovery data.",
          );
        }
        setPayload(body.data);
        setError(null);
      })
      .catch((cause) => {
        if ((cause as { name?: string }).name !== "AbortError") {
          setError(cause instanceof Error ? cause.message : "Request failed.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [scenarioId, reloadKey]);

  const recon = payload?.reconciliation ?? null;
  const latestRun = payload?.latestRun ?? null;
  const matchTone =
    !recon
      ? "border-border bg-secondary/50 text-muted-foreground"
      : recon.summary.matchPct >= 90
        ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
        : recon.summary.matchPct >= 60
          ? "border-amber-500/35 bg-amber-500/12 text-amber-300"
          : "border-rose-500/35 bg-rose-500/12 text-rose-300";

  return (
    <section className="rounded-xl border border-border bg-card/85">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="grid size-8 place-items-center rounded-lg border border-[#2885f1]/35 bg-[#2885f1]/12 text-[#59cbe8]">
            <Network size={16} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-foreground">
                LAN Discovery &amp; Reconciliation
              </h2>
              <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums ${matchTone}`}>
                {recon ? `${recon.summary.matchPct}% Match` : "No completed run"}
              </span>
              {latestRun && (
                <span className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {latestRun.scope.mode} · {latestRun.status}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {latestRun
                ? `Scope: ${latestRun.scope.name} (${latestRun.scope.cidrs.join(", ")}) · Last run: ${new Date(latestRun.completedAt ?? latestRun.createdAt).toLocaleString()}`
                : "Compare designed topology against live ARP/ICMP/LLDP observations from the PACE LAN Collector."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setError(null);
              setReloadKey((k) => k + 1);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCw className={loading ? "animate-spin" : ""} size={14} />
            Refresh
          </Button>
          <Button
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-border p-4">
          {error && (
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-sm text-rose-300">
              {error}
            </p>
          )}

          {loading && !payload ? (
            <p className="text-sm text-muted-foreground">Loading discovery reconciliation…</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-border bg-secondary/35 p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Matched</span>
                    <CheckCircle2 className="text-emerald-400" size={14} />
                  </div>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">
                    {recon?.summary.matchedDevices ?? 0}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      / {recon?.summary.designedDevices ?? 0} designed
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Missing from LAN</span>
                    <Unplug className="text-amber-400" size={14} />
                  </div>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-amber-300">
                    {recon?.summary.missingDevices ?? 0}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Shadow IT (Unplanned)</span>
                    <AlertTriangle className="text-rose-400" size={14} />
                  </div>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-300">
                    {recon?.summary.shadowItDevices ?? 0}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-secondary/35 p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Observed Links</span>
                    <Network className="text-[#59cbe8]" size={14} />
                  </div>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">
                    {recon?.summary.observedLinks ?? 0}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      ({recon?.summary.unexpectedLinks ?? 0} unexpected)
                    </span>
                  </p>
                </div>
              </div>

              <div className="inline-flex flex-wrap gap-1 rounded-lg border border-border bg-secondary/35 p-1">
                {(
                  [
                    ["shadow", `Shadow IT (${recon?.summary.shadowItDevices ?? 0})`],
                    ["missing", `Missing Designed (${recon?.summary.missingDevices ?? 0})`],
                    ["matched", `Matched & Drift (${recon?.summary.matchedDevices ?? 0})`],
                    ["collector", "Collector Setup"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      tab === key
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    key={key}
                    onClick={() => setTab(key)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tab === "collector" ? (
                <div className="space-y-2 rounded-lg border border-border bg-[#0c1522] p-3 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold text-[#59cbe8]">
                    <Terminal size={13} /> Standalone Linux LAN Collector (Zero external deps)
                  </p>
                  <p className="text-muted-foreground">
                    Run on an internal Linux host with access to the allowlisted VLANs. Configure{" "}
                    <code className="text-foreground">DISCOVERY_ENABLED=true</code> and{" "}
                    <code className="text-foreground">DISCOVERY_PRINCIPALS_JSON</code> on PACE IT Central.
                  </p>
                  <pre className="overflow-x-auto rounded border border-border bg-black/40 p-2.5 font-mono text-[11px] text-emerald-200">
{`PACE_API_URL=https://itcentral.pace.edu.vn \\
PACE_DISCOVERY_TOKEN=<32+-char-bearer-token> \\
node infra/discovery/pace-lan-collector.mjs --once`}
                  </pre>
                  <p className="text-muted-foreground">
                    Add <code className="text-foreground">--mock</code> to test against a{" "}
                    <code className="text-foreground">MOCK</code> scope without probing the LAN.
                  </p>
                </div>
              ) : !recon ? (
                <p className="rounded-lg border border-border bg-secondary/20 p-4 text-sm text-muted-foreground">
                  No completed discovery run for this scenario yet. Open the{" "}
                  <strong>Collector Setup</strong> tab to run your first scan.
                </p>
              ) : tab === "shadow" ? (
                recon.shadowItDevices.length === 0 ? (
                  <p className="text-sm text-emerald-300">
                    No Shadow IT devices detected in the latest discovery run.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-1.5 pr-3 font-medium">IP</th>
                          <th className="py-1.5 pr-3 font-medium">Hostname</th>
                          <th className="py-1.5 pr-3 font-medium">MAC</th>
                          <th className="py-1.5 pr-3 font-medium">Source</th>
                          <th className="py-1.5 font-medium">Seen</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {recon.shadowItDevices.map((device) => (
                          <tr key={device.id}>
                            <td className="py-1.5 pr-3 font-mono">{device.ip}</td>
                            <td className="py-1.5 pr-3">{device.hostname ?? "—"}</td>
                            <td className="py-1.5 pr-3 font-mono">{device.mac ?? "—"}</td>
                            <td className="py-1.5 pr-3">{device.source}</td>
                            <td className="py-1.5 text-muted-foreground">
                              {new Date(device.seenAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : tab === "missing" ? (
                recon.missingDevices.length === 0 ? (
                  <p className="text-sm text-emerald-300">
                    Every designed device was observed on the LAN.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-1.5 pr-3 font-medium">Hostname</th>
                          <th className="py-1.5 pr-3 font-medium">Designed IP</th>
                          <th className="py-1.5 pr-3 font-medium">Serial</th>
                          <th className="py-1.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {recon.missingDevices.map((device) => (
                          <tr key={device.id}>
                            <td className="py-1.5 pr-3 font-medium">{device.hostname}</td>
                            <td className="py-1.5 pr-3 font-mono">
                              {device.managementIp ?? "—"}
                            </td>
                            <td className="py-1.5 pr-3 font-mono">
                              {device.serialNumber ?? "—"}
                            </td>
                            <td className="py-1.5">{device.status ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : recon.matchedDevices.length === 0 ? (
                <p className="text-sm text-muted-foreground">No matched devices in this run.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-1.5 pr-3 font-medium">Designed</th>
                        <th className="py-1.5 pr-3 font-medium">Observed IP</th>
                        <th className="py-1.5 pr-3 font-medium">Match</th>
                        <th className="py-1.5 font-medium">Drift</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {recon.matchedDevices.map((pair) => (
                        <tr key={pair.designed.id}>
                          <td className="py-1.5 pr-3 font-medium">{pair.designed.hostname}</td>
                          <td className="py-1.5 pr-3 font-mono">{pair.observed.ip}</td>
                          <td className="py-1.5 pr-3">{pair.matchMethod}</td>
                          <td className="py-1.5">
                            {pair.drift.length > 0 ? (
                              <span className="text-amber-300">{pair.drift.join(", ")}</span>
                            ) : (
                              <span className="text-emerald-300">Aligned</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
