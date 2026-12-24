"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AgentView, DeviceLinksSnapshot, DeviceSummary } from "@/server/soc/deviceReconciliationService";

import { EnrollModal, LinkModal } from "./modals";

type Tab = "linked" | "shadow" | "unmatched";
type Dialog = { type: "enroll" } | { type: "link"; deviceInstanceId?: string; wazuhAgentId?: string } | null;

async function callApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = (await response.json().catch(() => null)) as { data: T; errors?: { message: string }[] } | null;
  if (!response.ok || !body) throw new Error(body?.errors?.[0]?.message ?? `Request failed (HTTP ${response.status}).`);
  return body.data;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Request failed.");
const percent = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `${value}%`);
const LINK = "font-semibold text-primary hover:underline";

function Table({ headings, empty, children }: { headings: string[]; empty: string | null; children: React.ReactNode }) {
  if (empty) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-3xl text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            {headings.map((heading) => (
              <th className="pb-3 pr-4" key={heading}>
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function DeviceCell({ device }: { device: DeviceSummary }) {
  return (
    <td className="py-3 pr-4">
      <Link className={LINK} href={`/inventory/${device.id}?scenarioId=${device.scenarioId}`}>
        {device.hostname}
      </Link>
      <span className="block text-xs text-muted-foreground">
        {device.category} · {device.managementIp ?? "no IP"} · {device.scenarioName}
      </span>
      <Link
        className="block text-xs text-primary hover:underline"
        href={`/floors/${device.floorId}/map?scenarioId=${device.scenarioId}`}
      >
        {device.locationLabel} (map)
      </Link>
    </td>
  );
}

function AgentCell({ agent }: { agent: AgentView }) {
  return (
    <td className="py-3 pr-4">
      <span className="font-medium">
        {agent.id} · {agent.name}
      </span>
      <span className="block text-xs text-muted-foreground">
        {agent.ip ?? "no IP"} · {agent.os ?? "OS unknown"} · {agent.status ?? "status unknown"}
      </span>
      <Link className="text-xs text-primary hover:underline" href={`/soc/logs?agent=${encodeURIComponent(agent.id)}`}>
        View events
      </Link>
    </td>
  );
}

export function DeviceLinksClient() {
  const [snapshot, setSnapshot] = useState<DeviceLinksSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("linked");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [linkError, setLinkError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setSnapshot(await callApi<DeviceLinksSnapshot>("/api/soc/device-links", { signal }));
    } catch (cause) {
      if (!signal?.aborted) setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the request resolves.
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function mutate(url: string, init: RequestInit, onError: (message: string) => void): Promise<unknown> {
    setBusy(true);
    setNotice("");
    setError("");
    setLinkError("");
    try {
      const data = await callApi<unknown>(url, { headers: { "Content-Type": "application/json" }, ...init });
      await load();
      return data;
    } catch (cause) {
      onError(messageOf(cause));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function autoMatch() {
    const result = (await mutate(
      "/api/soc/device-links",
      { method: "POST", body: JSON.stringify({ action: "auto-reconcile" }) },
      setError,
    )) as { created: number } | null;
    if (result) setNotice(`Auto-match created ${result.created} link(s).`);
  }

  async function link(deviceInstanceId: string, wazuhAgentId: string) {
    const result = await mutate(
      "/api/soc/device-links",
      { method: "POST", body: JSON.stringify({ action: "link", deviceInstanceId, wazuhAgentId }) },
      setLinkError,
    );
    if (result) {
      setDialog(null);
      setNotice("Link saved.");
    }
  }

  async function unlink(linkId: string, hostname: string) {
    if (!window.confirm(`Unlink ${hostname} from its Wazuh agent?`)) return;
    const result = await mutate(`/api/soc/device-links/${encodeURIComponent(linkId)}`, { method: "DELETE" }, setError);
    if (result) setNotice(`${hostname} unlinked.`);
  }

  function openLink(preset: { deviceInstanceId?: string; wazuhAgentId?: string }) {
    setLinkError("");
    setDialog({ type: "link", ...preset });
  }

  const stats = snapshot?.stats;
  const tabs: { key: Tab; label: string }[] = [
    { key: "linked", label: "Linked (1-1)" },
    { key: "shadow", label: "Shadow IT (No Twin Asset)" },
    { key: "unmatched", label: "Unmatched Twin Devices" },
  ];
  const wazuhDown = snapshot && !snapshot.wazuhAvailable;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Device Links</h1>
          <p className="mt-1 text-muted-foreground">Digital Twin devices ↔ Wazuh agents</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !snapshot?.wazuhAvailable} onClick={() => void autoMatch()} type="button">
            {busy ? "Working…" : "Auto-match now"}
          </Button>
          <Button disabled={!snapshot} onClick={() => openLink({})} type="button" variant="outline">
            Link device
          </Button>
          <Button disabled={!snapshot} onClick={() => setDialog({ type: "enroll" })} type="button" variant="outline">
            Enroll device
          </Button>
          <Link className={`self-center text-sm ${LINK}`} href="/soc/cases">
            SOC cases →
          </Link>
        </div>
      </div>

      {wazuhDown && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm" role="status">
          Wazuh Manager is not reachable: {snapshot.wazuhError} Saved links are shown without live data.
        </p>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Linked 1-1", stats?.linked],
          ["Unmatched Twin devices", stats?.unmatchedDevices],
          ["Shadow IT agents", stats?.shadowIt],
          ["Wazuh online", stats?.wazuhOnline],
        ].map(([label, value]) => (
          <Card key={label}>
            <CardContent>
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="mt-2 text-3xl font-bold">{value ?? "—"}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map((item) => (
          <Button
            aria-selected={tab === item.key}
            key={item.key}
            onClick={() => setTab(item.key)}
            role="tab"
            size="sm"
            type="button"
            variant={tab === item.key ? "default" : "outline"}
          >
            {item.label}
          </Button>
        ))}
      </div>

      <Card>
        <CardContent>
          {!snapshot ? (
            <p className="text-sm text-muted-foreground">{error ? "Data is unavailable." : "Loading…"}</p>
          ) : tab === "linked" ? (
            <Table
              empty={snapshot.linked.length ? null : "No links yet. Run auto-match or link a device manually."}
              headings={["Device", "Agent", "Match", "CPU / RAM / Disk", "CVEs", "Actions"]}
            >
              {snapshot.linked.map((row) => (
                <tr className="border-t align-top" key={row.id}>
                  <DeviceCell device={row.device} />
                  <AgentCell
                    agent={
                      row.agent ?? {
                        id: row.wazuhAgentId,
                        name: row.cachedAgentName ?? "",
                        ip: row.cachedAgentIp,
                        os: null,
                        status: row.cachedStatus ? `last known: ${row.cachedStatus}` : null,
                        version: null,
                        lastKeepAlive: null,
                      }
                    }
                  />
                  <td className="py-3 pr-4">{row.matchMethod}</td>
                  <td className="py-3 pr-4">
                    {percent(row.metrics?.cpu)} / {percent(row.metrics?.memory)} / {percent(row.metrics?.storage)}
                  </td>
                  <td className="py-3 pr-4">
                    {row.vulnerabilities
                      ? `${row.vulnerabilities.total} (${row.vulnerabilities.bySeverity.Critical ?? 0} critical)`
                      : "—"}
                  </td>
                  <td className="py-3">
                    <Button disabled={busy} onClick={() => void unlink(row.id, row.device.hostname)} size="sm" type="button" variant="outline">
                      Unlink
                    </Button>
                  </td>
                </tr>
              ))}
            </Table>
          ) : tab === "shadow" ? (
            <div className="space-y-8">
              <Table
                empty={
                  wazuhDown
                    ? "Shadow IT cannot be assessed while Wazuh is unreachable."
                    : snapshot.shadowItAgents.length
                      ? null
                      : "No agents without a Twin asset."
                }
                headings={["Agent", "Actions"]}
              >
                {snapshot.shadowItAgents.map((agent) => (
                  <tr className="border-t align-top" key={agent.id}>
                    <AgentCell agent={agent} />
                    <td className="py-3">
                      <Button onClick={() => openLink({ wazuhAgentId: agent.id })} size="sm" type="button" variant="outline">
                        Link to device
                      </Button>
                    </td>
                  </tr>
                ))}
              </Table>
              {snapshot.pendingAgents.length > 0 && (
                <section className="space-y-3">
                  <h2 className="font-semibold">Resembles a Twin asset, not linked yet</h2>
                  <Table empty={null} headings={["Agent", "Suggestion", "Actions"]}>
                    {snapshot.pendingAgents.map((agent) => (
                      <tr className="border-t align-top" key={agent.id}>
                        <AgentCell agent={agent} />
                        <td className="py-3 pr-4">
                          {agent.suggestion
                            ? `${agent.suggestion.matchMethod}: ${agent.suggestion.matchedValue}`
                            : "Needs a manual decision"}
                        </td>
                        <td className="py-3">
                          <Button
                            onClick={() =>
                              openLink({
                                wazuhAgentId: agent.id,
                                deviceInstanceId: agent.suggestion?.deviceInstanceId,
                              })
                            }
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Link to device
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </Table>
                </section>
              )}
            </div>
          ) : (
            <Table
              empty={snapshot.unmatchedDevices.length ? null : "Every Twin device is linked, or there are none yet."}
              headings={["Device", "Status", "Actions"]}
            >
              {snapshot.unmatchedDevices.map((device) => (
                <tr className="border-t align-top" key={device.id}>
                  <DeviceCell device={device} />
                  <td className="py-3 pr-4">{device.status}</td>
                  <td className="py-3">
                    <Button onClick={() => openLink({ deviceInstanceId: device.id })} size="sm" type="button" variant="outline">
                      Link agent
                    </Button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </CardContent>
      </Card>

      {snapshot && dialog?.type === "enroll" && (
        <EnrollModal enrollment={snapshot.enrollment} onClose={() => setDialog(null)} />
      )}
      {snapshot && dialog?.type === "link" && (
        <LinkModal
          busy={busy}
          error={linkError}
          initial={dialog}
          onClose={() => setDialog(null)}
          onSubmit={(deviceInstanceId, agentId) => void link(deviceInstanceId, agentId)}
          snapshot={snapshot}
        />
      )}
    </div>
  );
}
