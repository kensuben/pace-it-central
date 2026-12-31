"use client";

import {
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderCog,
  HardDrive,
  Network,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { apiRequest, useResource, useUser } from "@/components/itam/api";
import { Badge, type Tone } from "@/components/itam/status-badges";
import {
  DataTable,
  EmptyState,
  ErrorNotice,
  inputClass,
  Select,
  Skeleton,
  Tabs,
} from "@/components/itam/ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WazuhAgent, WazuhEnrollmentToken, WazuhGroup } from "@/server/soc/wazuhClient";

import {
  isValidAgentGroup,
  isValidAgentName,
  isValidAgentVersion,
  isValidGpgFingerprint,
  isValidManagerHost,
  isWazuhV5Version,
  linuxInstallCommand,
  linuxInstallScript,
  linuxMetricsCollectorCommand,
  linuxMetricsCollectorScript,
  macosInstallCommand,
  macosInstallScript,
  macosMetricsCollectorCommand,
  macosMetricsCollectorScript,
  rhelInstallCommand,
  rhelInstallScript,
  WAZUH_OFFICIAL_GPG_FPR,
  windowsInstallCommand,
  windowsMetricsCollectorCommand,
} from "../devices/enrollCommands";

type ConsoleTab = "agents" | "groups" | "deploy";
type OsTab = "ubuntu" | "rhel" | "windows" | "macos";

interface AgentsPayload {
  available: boolean;
  message?: string;
  agents: WazuhAgent[];
  groups: WazuhGroup[];
  manager: {
    version: string | null;
    hostname: string | null;
    type: string | null;
    status: string | null;
    managerHost: string | null;
  } | null;
  indexer: { available: boolean; status?: string; message?: string };
  metricsCollector?: { ingestUrl: string; ingestToken: string } | null;
  summary: {
    total: number;
    active: number;
    disconnected: number;
    never_connected: number;
    pending: number;
  };
}

interface AgentDetailPayload {
  available: boolean;
  message?: string;
  agent: WazuhAgent | null;
  hardware: Record<string, unknown> | null;
  os: Record<string, unknown> | null;
  netaddr: Record<string, unknown>[];
  ports: Record<string, unknown>[];
  packages: Record<string, unknown>[];
  metrics: {
    cpu: number | null;
    memory: number | null;
    storage: number | null;
    source: string;
  } | null;
}

interface GroupConfigPayload {
  available: boolean;
  message?: string;
  groupId: string;
  xml: string;
}

const PACE_CONFIG_TEMPLATES: { id: string; label: string; snippet: string }[] = [
  {
    id: "metrics",
    label: "PACE Metrics Wodle",
    snippet: `  <!-- PACE host CPU/RAM/Disk collector (rules 100010-100016) -->
  <wodle name="command">
    <disabled>no</disabled>
    <tag>soc-metrics</tag>
    <command>/var/ossec/wodles/metrics-collector.sh</command>
    <interval>1m</interval>
    <ignore_output>no</ignore_output>
    <run_on_start>yes</run_on_start>
    <timeout>30</timeout>
  </wodle>`,
  },
  {
    id: "fim",
    label: "Linux FIM /etc",
    snippet: `  <!-- Real-time integrity monitoring for critical files (Docker overlay excluded) -->
  <syscheck>
    <disabled>no</disabled>
    <frequency>21600</frequency>
    <directories realtime="yes" check_all="yes">/etc/ssh,/etc/sudoers.d</directories>
    <directories check_all="yes">/etc/passwd,/etc/shadow,/etc/group</directories>
    <ignore type="sregex">^/var/lib/docker</ignore>
    <ignore type="sregex">^/var/lib/containerd</ignore>
  </syscheck>`,
  },
  {
    id: "docker-fim-ignore",
    label: "Docker FIM Exclusions",
    snippet: `  <!-- Exclude Docker/containerd runtime layers from FIM to avoid Disk I/O and CPU spikes -->
  <syscheck>
    <ignore type="sregex">^/var/lib/docker</ignore>
    <ignore type="sregex">^/var/lib/containerd</ignore>
  </syscheck>`,
  },
  {
    id: "syscollector",
    label: "Syscollector Inventory",
    snippet: `  <wodle name="syscollector">
    <disabled>no</disabled>
    <interval>1h</interval>
    <scan_on_start>yes</scan_on_start>
    <hardware>yes</hardware>
    <os>yes</os>
    <network>yes</network>
    <packages>yes</packages>
    <ports all="no">yes</ports>
    <processes>yes</processes>
  </wodle>`,
  },
  {
    id: "docker",
    label: "Docker Listener",
    snippet: `  <wodle name="docker-listener">
    <disabled>no</disabled>
    <interval>1m</interval>
    <attempts>5</attempts>
    <run_on_start>yes</run_on_start>
  </wodle>`,
  },
];

function statusTone(status?: string): Tone {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return "green";
  if (s === "disconnected") return "red";
  if (s === "pending" || s === "never_connected") return "amber";
  return "gray";
}

function formatTime(value?: string): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function cleanVersion(raw?: string | null): string {
  if (!raw) return "";
  return raw.replace(/^v/i, "").match(/\d{1,2}\.\d{1,2}\.\d{1,2}/)?.[0] ?? "";
}

function insertBeforeClosingTag(xml: string, snippet: string): string {
  const idx = xml.lastIndexOf("</agent_config>");
  if (idx === -1) return `<agent_config>\n${snippet}\n</agent_config>\n`;
  return `${xml.slice(0, idx).trimEnd()}\n\n${snippet}\n\n${xml.slice(idx)}`;
}

function downloadShellScript(filename: string, rawScript: string) {
  const lf = rawScript.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blob = new Blob([lf], { type: "text/x-shellscript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function CopyBlock({
  title,
  command,
  hint,
  download,
}: {
  title: string;
  command: string | null;
  hint: string;
  download?: { filename: string; content: string | null };
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 1800);
    } catch {
      setCopyState("failed");
      window.setTimeout(() => setCopyState("idle"), 2600);
    }
  }
  const canDownload = Boolean(download?.content);
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-[#08101a]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[#0c1522] px-4 py-2.5">
        <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Terminal className="text-[#59cbe8]" size={13} />
          {title}
        </span>
        <div className="flex items-center gap-2">
          {canDownload && download?.content && (
            <Button
              className="h-7 px-2.5 text-xs"
              onClick={() => downloadShellScript(download.filename, download.content!)}
              size="sm"
              type="button"
              variant="outline"
            >
              <Download size={12} />
              Download .sh
            </Button>
          )}
          {command && (
            <Button className="h-7 px-2.5 text-xs" onClick={() => void copy()} size="sm" type="button" variant="outline">
              {copyState === "copied" ? <Check className="text-emerald-300" size={12} /> : <Copy size={12} />}
              {copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed" : "Copy"}
            </Button>
          )}
        </div>
      </div>
      {canDownload && download && (
        <div className="border-b border-border bg-[#0a1320] px-4 py-2 text-[11px] text-muted-foreground">
          Run: <code className="font-mono text-foreground">sudo bash {download.filename}</code> · Do not open and re-save this file in a Windows text editor (must keep LF line endings).
        </div>
      )}
      {command ? (
        <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-[#cfe8ff]">{command}</pre>
      ) : (
        <p className="p-4 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

export function AgentsConsole() {
  const user = useUser();
  const isAdmin = user?.role === "ADMIN";
  const [tab, setTab] = useState<ConsoleTab>("agents");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  const resource = useResource<AgentsPayload>("/api/soc/agents");
  const data = resource.data;
  const agents = useMemo(() => data?.agents ?? [], [data]);
  const groups = useMemo(() => data?.groups ?? [], [data]);

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((agent) => {
      if (statusFilter && (agent.status ?? "").toLowerCase() !== statusFilter) return false;
      if (groupFilter && !(agent.group ?? []).includes(groupFilter)) return false;
      if (!q) return true;
      return (
        agent.id.toLowerCase().includes(q) ||
        agent.name.toLowerCase().includes(q) ||
        (agent.ip?.toLowerCase().includes(q) ?? false) ||
        (agent.os?.name?.toLowerCase().includes(q) ?? false) ||
        (agent.group?.some((g) => g.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [agents, search, statusFilter, groupFilter]);

  async function runAgentAction(body: Record<string, unknown>, okMessage: string) {
    setBusy(true);
    setNotice(undefined);
    setActionError(undefined);
    try {
      await apiRequest("/api/soc/agents", { method: "POST", body });
      setNotice(okMessage);
      resource.reload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  const tabs = [
    { id: "agents" as const, label: "Agents", icon: <Cpu size={14} />, count: data?.summary.total },
    { id: "groups" as const, label: "Groups & Config", icon: <FolderCog size={14} />, count: groups.length || undefined },
    { id: "deploy" as const, label: "Deploy Agent", icon: <Download size={14} /> },
  ];

  const wazuhDown = data && !data.available;

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#59cbe8]">
              SOC Monitor · Wazuh SIEM
            </p>
            {data && (
              <Badge tone={data.available ? "green" : "red"}>
                Manager {data.available ? (data.manager?.version ?? "Online") : "Offline"}
              </Badge>
            )}
            {data && (
              <Badge tone={data.indexer.available ? "green" : "amber"}>
                Indexer {data.indexer.available ? "Online" : "Offline"}
              </Badge>
            )}
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Wazuh Agents
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href="/soc/devices"
          >
            Device Links
          </Link>
          {isAdmin && (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href="/admin/settings"
            >
              SIEM Settings
            </Link>
          )}
          <Button
            disabled={resource.loading}
            onClick={resource.reload}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCw className={resource.loading ? "animate-spin" : undefined} size={14} />
            Refresh
          </Button>
          <Button onClick={() => setTab("deploy")} size="sm" type="button">
            <Plus size={14} />
            Deploy Agent
          </Button>
        </div>
      </header>

      {/* Compact Stats Bar */}
      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-[#0f1a29]/90 sm:flex sm:flex-wrap sm:divide-x sm:divide-y-0">
        {[
          { label: "Total", value: data?.summary.total, className: "text-foreground" },
          { label: "Active", value: data?.summary.active, className: "text-emerald-300" },
          { label: "Disconnected", value: data?.summary.disconnected, className: data?.summary.disconnected ? "text-rose-300" : "text-foreground" },
          { label: "Never Connected", value: data?.summary.never_connected, className: "text-amber-300" },
          { label: "Groups", value: data ? groups.length : undefined, className: "text-[#59cbe8]" },
        ].map((item) => (
          <div className="flex flex-1 items-center justify-between gap-2 px-4 py-2.5" key={item.label}>
            <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
            <span className={cn("font-display text-lg font-semibold tabular-nums", item.className)}>
              {item.value ?? "—"}
            </span>
          </div>
        ))}
      </div>

      {wazuhDown && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-sm text-amber-200" role="alert">
          <span className="flex items-center gap-2">
            <ShieldAlert size={16} />
            Wazuh Manager unreachable: {data.message}
          </span>
          {isAdmin && (
            <Link className="text-xs font-semibold text-[#59cbe8] hover:underline" href="/admin/settings">
              Check SIEM settings →
            </Link>
          )}
        </div>
      )}
      {resource.error && <ErrorNotice error={resource.error} onRetry={resource.reload} />}
      {actionError && <ErrorNotice error={actionError} />}
      {notice && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200" role="status">
          {notice}
        </div>
      )}
      {user && !isAdmin && (
        <p className="rounded-xl border border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Read-only view: only ADMIN users can restart agents, delete agents, or edit group configurations.
        </p>
      )}

      <Tabs active={tab} onChange={setTab} tabs={tabs} />

      {tab === "agents" ? (
        <div className="space-y-3">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={14} />
              <input
                aria-label="Search agents"
                className={`${inputClass} pl-9`}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, name, IP, OS, group…"
                type="search"
                value={search}
              />
            </div>
            <div className="w-44">
              <Select
                aria-label="Status"
                empty="All statuses"
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { value: "active", label: "Active" },
                  { value: "disconnected", label: "Disconnected" },
                  { value: "pending", label: "Pending" },
                  { value: "never_connected", label: "Never connected" },
                ]}
                value={statusFilter}
              />
            </div>
            <div className="w-44">
              <Select
                aria-label="Group"
                empty="All groups"
                onChange={(e) => setGroupFilter(e.target.value)}
                options={groups.map((g) => ({ value: g.name, label: `${g.name}${g.count !== undefined ? ` (${g.count})` : ""}` }))}
                value={groupFilter}
              />
            </div>
            {isAdmin && data?.available && (
              <Button
                className="ml-auto"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Restart ALL connected Wazuh agents?")) {
                    void runAgentAction({ action: "restart-all" }, "Restart signal sent to all agents.");
                  }
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <RotateCw size={14} />
                Restart All
              </Button>
            )}
          </div>

          {!data ? (
            <Skeleton rows={5} />
          ) : filteredAgents.length === 0 ? (
            <EmptyState
              description={
                agents.length === 0
                  ? "Deploy your first Wazuh agent using the Deploy Agent tab to start collecting logs and security events."
                  : "Try clearing the search or status/group filters."
              }
              title={agents.length === 0 ? "No Wazuh agents registered yet" : "No agents match these filters"}
            >
              <Button onClick={() => setTab("deploy")} size="sm" type="button">
                <Download size={14} />
                Deploy Agent
              </Button>
            </EmptyState>
          ) : (
            <DataTable
              headers={["Agent", "Status", "IP", "OS", "Version", "Groups", "Last Keep-Alive", ""]}
            >
              {filteredAgents.map((agent) => (
                <tr key={agent.id}>
                  <td>
                    <button
                      className="cursor-pointer text-left hover:text-[#59cbe8]"
                      onClick={() => setSelectedAgentId(agent.id)}
                      type="button"
                    >
                      <span className="font-display font-semibold text-foreground">{agent.name}</span>
                      <span className="ml-2 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-[#abe3fe]">
                        #{agent.id}
                      </span>
                    </button>
                  </td>
                  <td>
                    <Badge tone={statusTone(agent.status)}>{agent.status ?? "unknown"}</Badge>
                  </td>
                  <td className="font-mono text-xs text-muted-foreground">{agent.ip ?? "—"}</td>
                  <td className="text-xs text-muted-foreground">
                    {agent.os?.name ? `${agent.os.name}${agent.os.version ? ` ${agent.os.version}` : ""}` : "—"}
                  </td>
                  <td className="font-mono text-xs text-muted-foreground">{agent.version ?? "—"}</td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {(agent.group ?? []).length === 0 ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        (agent.group ?? []).map((g) => (
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-foreground" key={g}>
                            {g}
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="text-xs tabular-nums text-muted-foreground">
                    {formatTime(agent.lastKeepAlive)}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button onClick={() => setSelectedAgentId(agent.id)} size="sm" type="button" variant="outline">
                        Inspect
                      </Button>
                      <Link
                        className={buttonVariants({ variant: "ghost", size: "sm" })}
                        href={`/soc/logs?agent=${encodeURIComponent(agent.id)}`}
                      >
                        Logs
                      </Link>
                      {isAdmin && (
                        <Button
                          aria-label={`Restart agent ${agent.name}`}
                          disabled={busy}
                          onClick={() =>
                            void runAgentAction(
                              { action: "restart", agentId: agent.id },
                              `Restart requested for ${agent.name} (#${agent.id}).`,
                            )
                          }
                          size="sm"
                          title="Restart agent"
                          type="button"
                          variant="ghost"
                        >
                          <RotateCw size={14} />
                        </Button>
                      )}
                      {isAdmin && agent.id !== "000" && (
                        <Button
                          aria-label={`Delete agent ${agent.name}`}
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`Delete agent ${agent.name} (#${agent.id}) from Wazuh Manager?`)) {
                              void runAgentAction(
                                { action: "delete", agentId: agent.id },
                                `Deleted agent ${agent.name} (#${agent.id}).`,
                              );
                            }
                          }}
                          size="sm"
                          title="Delete agent"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 className="text-rose-300" size={14} />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </div>
      ) : tab === "groups" ? (
        <GroupsConfigPanel
          groups={groups}
          isAdmin={isAdmin}
          onChanged={resource.reload}
        />
      ) : (
        <DeployAgentPanel
          groups={groups}
          isAdmin={isAdmin}
          managerHost={data?.manager?.managerHost ?? ""}
          managerVersion={cleanVersion(data?.manager?.version) || "5.0.0"}
          metricsCollector={data?.metricsCollector ?? null}
        />
      )}

      {selectedAgentId && (
        <AgentInspectorDrawer
          agentId={selectedAgentId}
          groups={groups}
          isAdmin={isAdmin}
          onAction={runAgentAction}
          onClose={() => setSelectedAgentId(null)}
        />
      )}
    </div>
  );
}

function GroupsConfigPanel({
  groups,
  isAdmin,
  onChanged,
}: {
  groups: WazuhGroup[];
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [selectedGroup, setSelectedGroup] = useState<string>(groups[0]?.name ?? "default");
  const [newGroup, setNewGroup] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();

  const activeGroup = groups.some((g) => g.name === selectedGroup)
    ? selectedGroup
    : (groups[0]?.name ?? "default");
  const configRes = useResource<GroupConfigPayload>(
    `/api/soc/agents/groups?groupId=${encodeURIComponent(activeGroup)}`,
  );
  const xml = drafts[activeGroup] ?? configRes.data?.xml ?? "";

  async function createGroup(event: React.FormEvent) {
    event.preventDefault();
    const id = newGroup.trim();
    if (!id) return;
    setBusy(true);
    setMsg(undefined);
    setErr(undefined);
    try {
      await apiRequest("/api/soc/agents/groups", { method: "POST", body: { groupId: id } });
      setNewGroup("");
      setSelectedGroup(id);
      setMsg(`Created group "${id}".`);
      onChanged();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig() {
    setBusy(true);
    setMsg(undefined);
    setErr(undefined);
    try {
      await apiRequest("/api/soc/agents/groups", {
        method: "PUT",
        body: { groupId: activeGroup, xml },
      });
      setMsg(`Saved agent.conf for group "${activeGroup}".`);
      configRes.reload();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : "Could not save configuration.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteGroup(groupId: string) {
    if (!window.confirm(`Delete group "${groupId}"?`)) return;
    setBusy(true);
    setMsg(undefined);
    setErr(undefined);
    try {
      await apiRequest(`/api/soc/agents/groups?groupId=${encodeURIComponent(groupId)}`, {
        method: "DELETE",
      });
      setMsg(`Deleted group "${groupId}".`);
      if (activeGroup === groupId) setSelectedGroup("default");
      onChanged();
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : "Could not delete group.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_1fr]">
      {/* Group List */}
      <div className="space-y-3 rounded-xl border border-border bg-[#0f1a29]/90 p-3">
        <h2 className="px-1 font-display text-sm font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          Agent Groups
        </h2>
        <div className="space-y-1">
          {(groups.length ? groups : [{ name: "default", count: 0 }]).map((group) => {
            const active = group.name === activeGroup;
            return (
              <div
                className={cn(
                  "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors",
                  active ? "bg-[#2885f1]/20 text-white" : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground",
                )}
                key={group.name}
              >
                <button
                  className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                  onClick={() => {
                    setSelectedGroup(group.name);
                    setMsg(undefined);
                    setErr(undefined);
                  }}
                  type="button"
                >
                  <span className="truncate font-medium">{group.name}</span>
                  <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[11px] tabular-nums">
                    {group.count ?? 0}
                  </span>
                </button>
                {isAdmin && group.name !== "default" && (
                  <button
                    aria-label={`Delete group ${group.name}`}
                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-rose-500/15 hover:text-rose-300"
                    disabled={busy}
                    onClick={() => void deleteGroup(group.name)}
                    type="button"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {isAdmin && (
          <form className="flex gap-1.5 border-t border-border pt-3" onSubmit={(e) => void createGroup(e)}>
            <input
              aria-label="New group name"
              className={`${inputClass} h-9 text-xs`}
              onChange={(e) => setNewGroup(e.target.value)}
              placeholder="e.g. linux-servers"
              value={newGroup}
            />
            <Button className="h-9 shrink-0 px-2.5" disabled={busy || !newGroup.trim()} size="sm" type="submit">
              <Plus size={14} />
            </Button>
          </form>
        )}
      </div>

      {/* XML Editor */}
      <div className="space-y-3 rounded-xl border border-border bg-[#0f1a29]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">
              {activeGroup} / <span className="font-mono text-base text-[#59cbe8]">agent.conf</span>
            </h2>
            <p className="text-xs text-muted-foreground">
              Centralized XML configuration pushed automatically to all agents in this group.
            </p>
          </div>
          {isAdmin && (
            <Button disabled={busy || configRes.loading} onClick={() => void saveConfig()} size="sm" type="button">
              {busy ? "Saving…" : "Save agent.conf"}
            </Button>
          )}
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              Insert template:
            </span>
            {PACE_CONFIG_TEMPLATES.map((tpl) => (
              <Button
                className="h-7 px-2.5 text-xs"
                key={tpl.id}
                onClick={() =>
                  setDrafts((prev) => ({
                    ...prev,
                    [activeGroup]: insertBeforeClosingTag(xml, tpl.snippet),
                  }))
                }
                size="sm"
                type="button"
                variant="outline"
              >
                + {tpl.label}
              </Button>
            ))}
          </div>
        )}

        {err && <ErrorNotice error={err} />}
        {msg && (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200" role="status">
            {msg}
          </div>
        )}

        {configRes.loading && !configRes.data ? (
          <Skeleton rows={6} />
        ) : (
          <textarea
            aria-label={`agent.conf XML for ${activeGroup}`}
            className="min-h-[22rem] w-full rounded-xl border border-input bg-[#08101a] p-4 font-mono text-xs leading-relaxed text-[#cfe8ff] outline-none focus-visible:border-[#59cbe8] focus-visible:ring-2 focus-visible:ring-[#59cbe8]/25 disabled:opacity-70"
            disabled={!isAdmin}
            onChange={(e) => setDrafts((prev) => ({ ...prev, [activeGroup]: e.target.value }))}
            spellCheck={false}
            value={xml}
          />
        )}
      </div>
    </div>
  );
}

function isIpLiteral(value: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) || value.includes(":");
}

function DeployAgentPanel({
  groups,
  isAdmin,
  managerHost,
  managerVersion,
  metricsCollector,
}: {
  groups: WazuhGroup[];
  isAdmin: boolean;
  managerHost: string;
  managerVersion: string;
  metricsCollector: { ingestUrl: string; ingestToken: string } | null;
}) {
  const [hostOverride, setHostOverride] = useState<string | null>(null);
  const [versionOverride, setVersionOverride] = useState<string | null>(null);
  const [agentName, setAgentName] = useState("");
  const [group, setGroup] = useState("");
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [showMintedToken, setShowMintedToken] = useState(false);
  const [mintedCopyState, setMintedCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [gpgFingerprint, setGpgFingerprint] = useState(WAZUH_OFFICIAL_GPG_FPR);
  const [tokenTtl, setTokenTtl] = useState("12h");
  const [tokenMaxUses, setTokenMaxUses] = useState("1");
  const [tokenDesc, setTokenDesc] = useState("");
  const [embedCa, setEmbedCa] = useState(true);
  const [metricsCopyState, setMetricsCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [mintBusy, setMintBusy] = useState(false);
  const [mintMsg, setMintMsg] = useState<string>();
  const [mintErr, setMintErr] = useState<string>();
  const [osTab, setOsTab] = useState<OsTab>("ubuntu");

  const effectiveHost = hostOverride ?? managerHost;
  const effectiveVersion = versionOverride ?? managerVersion;
  const isV5 = isWazuhV5Version(effectiveVersion);
  const tokensRes = useResource<{
    available: boolean;
    tokens: Array<
      WazuhEnrollmentToken & {
        agentName?: string | null;
        note?: string | null;
        status?: "active" | "used" | "expired";
      }
    >;
    prunedCount?: number;
  }>(isV5 ? "/api/soc/agents/tokens" : null);
  const trimmedName = agentName.trim();
  const trimmedGroup = group.trim();
  const options = {
    agentName: trimmedName || undefined,
    group: trimmedGroup || undefined,
    gpgFingerprint: gpgFingerprint.trim() || WAZUH_OFFICIAL_GPG_FPR,
  };

  const hostValid = isValidManagerHost(effectiveHost);
  const requiresExactVersion = osTab === "windows" || osTab === "macos";
  const versionValid = requiresExactVersion
    ? isValidAgentVersion(effectiveVersion)
    : !effectiveVersion || isValidAgentVersion(effectiveVersion);
  const nameValid = !trimmedName || isValidAgentName(trimmedName);
  const groupValid = !trimmedGroup || isValidAgentGroup(trimmedGroup);
  const fprValid = isValidGpgFingerprint(gpgFingerprint.trim() || WAZUH_OFFICIAL_GPG_FPR);
  const hostIsHostname = hostValid && !isIpLiteral(effectiveHost);

  async function mintToken() {
    if (!hostValid) {
      setMintErr("Enter a valid Manager host/IP before minting a token.");
      return;
    }
    setMintBusy(true);
    setMintMsg(undefined);
    setMintErr(undefined);
    try {
      const res = await apiRequest<{ token: WazuhEnrollmentToken }>("/api/soc/agents/tokens", {
        method: "POST",
        body: {
          address: effectiveHost,
          ttl: tokenTtl.trim() || "12h",
          maxUses: Number(tokenMaxUses) || 1,
          description: tokenDesc.trim() || undefined,
          agentName: trimmedName || undefined,
          embedCa,
        },
      });
      if (res.data.token?.token) {
        setMintedToken(res.data.token.token);
        setShowMintedToken(false);
        setMintedCopyState("idle");
        setMintMsg("Minted enrollment token. Copy it now — Wazuh only returns the raw token once.");
      } else {
        setMintMsg("Enrollment token created.");
      }
      setTokenDesc("");
      tokensRes.reload();
    } catch (cause) {
      setMintErr(cause instanceof Error ? cause.message : "Could not mint enrollment token.");
    } finally {
      setMintBusy(false);
    }
  }

  async function revokeToken(tokenId: string) {
    if (!window.confirm(`Revoke enrollment token "${tokenId}"?`)) return;
    setMintBusy(true);
    setMintErr(undefined);
    try {
      await apiRequest(`/api/soc/agents/tokens?tokenId=${encodeURIComponent(tokenId)}`, {
        method: "DELETE",
      });
      setMintMsg(`Revoked token "${tokenId}".`);
      tokensRes.reload();
    } catch (cause) {
      setMintErr(cause instanceof Error ? cause.message : "Could not revoke token.");
    } finally {
      setMintBusy(false);
    }
  }

  async function copyMintedToken() {
    if (!mintedToken) return;
    try {
      await navigator.clipboard.writeText(mintedToken);
      setMintedCopyState("copied");
      window.setTimeout(() => setMintedCopyState("idle"), 1800);
    } catch {
      setMintedCopyState("failed");
      window.setTimeout(() => setMintedCopyState("idle"), 2600);
    }
  }

  async function copyMetricsToken() {
    if (!metricsCollector?.ingestToken) return;
    try {
      await navigator.clipboard.writeText(metricsCollector.ingestToken);
      setMetricsCopyState("copied");
      window.setTimeout(() => setMetricsCopyState("idle"), 1800);
    } catch {
      setMetricsCopyState("failed");
      window.setTimeout(() => setMetricsCopyState("idle"), 2600);
    }
  }

  const metricsOptions = metricsCollector
    ? {
        ingestUrl: metricsCollector.ingestUrl,
      }
    : undefined;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-[#0f1a29]/90 p-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-lg font-semibold text-foreground">Deploy a new Wazuh Agent</h2>
          <Badge tone={isV5 ? "violet" : "gray"}>{isV5 ? "Wazuh 5.x · HTTPS :1517" : "Wazuh 4.x · Legacy :1514/:1515"}</Badge>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Hardened script with <span className="font-mono text-foreground">umask 077</span>, isolated <span className="font-mono text-foreground">mktemp</span>, GPG fingerprint check, preflight TCP verification, and <span className="font-mono text-foreground">status=&apos;connected&apos;</span> check.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1 text-xs font-medium">
          <span>Wazuh Manager host</span>
          <input
            aria-invalid={effectiveHost.length > 0 && !hostValid}
            className={inputClass}
            onChange={(e) => setHostOverride(e.target.value.trim())}
            placeholder="192.168.250.20 or wazuh.pace.edu.vn"
            value={effectiveHost}
          />
          {!hostValid && (
            <span className="text-[11px] font-normal text-rose-300">
              Enter a valid hostname or IP address.
            </span>
          )}
        </label>
        <label className="grid gap-1 text-xs font-medium">
          <span>Agent version</span>
          <input
            aria-invalid={!versionValid}
            className={inputClass}
            onChange={(e) => setVersionOverride(e.target.value.trim())}
            placeholder="5.0.0"
            value={effectiveVersion}
          />
          {!versionValid && (
            <span className="text-[11px] font-normal text-rose-300">
              {requiresExactVersion
                ? "Enter an exact x.y.z version (required for this OS)."
                : "Use x.y.z format or leave blank for latest 5.x."}
            </span>
          )}
        </label>
        <label className="grid gap-1 text-xs font-medium">
          <span>Agent name (optional)</span>
          <input
            aria-invalid={!nameValid}
            className={inputClass}
            onChange={(e) => setAgentName(e.target.value)}
            placeholder="e.g. web-prod-01"
            value={agentName}
          />
          {!nameValid && (
            <span className="text-[11px] font-normal text-rose-300">
              Use 1–64 letters, digits, dots, underscores, or hyphens.
            </span>
          )}
        </label>
        <label className="grid gap-1 text-xs font-medium">
          <span>Assign group (optional)</span>
          <Select
            aria-label="Assign group"
            empty="default"
            onChange={(e) => setGroup(e.target.value)}
            options={groups.map((g) => ({ value: g.name, label: g.name }))}
            value={group}
          />
          {!groupValid && (
            <span className="text-[11px] font-normal text-rose-300">
              Invalid group name format.
            </span>
          )}
        </label>
      </div>

      {/* GPG Fingerprint */}
      <div className="grid gap-3">
        <label className="grid gap-1 text-xs font-medium">
          <span>Wazuh GPG key fingerprint (40-hex pinned verification)</span>
          <input
            aria-invalid={!fprValid}
            className={`${inputClass} font-mono text-xs`}
            onChange={(e) => setGpgFingerprint(e.target.value)}
            placeholder={WAZUH_OFFICIAL_GPG_FPR}
            value={gpgFingerprint}
          />
          {!fprValid && (
            <span className="text-[11px] font-normal text-rose-300">
              Must be a 40-character hexadecimal GPG fingerprint.
            </span>
          )}
        </label>
      </div>

      {/* Wazuh 5.0 Enrollment Tokens section */}
      {isV5 && (
        <div className="space-y-3 rounded-xl border border-[#59cbe8]/30 bg-[#0b1626]/90 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-foreground">
                Wazuh 5.0 Enrollment Tokens
              </h3>
              <p className="text-xs text-muted-foreground">
                Agents enroll over HTTPS port <span className="font-mono text-foreground">1517</span> with a scoped token (replaces 4.x <span className="font-mono">authd.pass</span>). Paste the token when the script prompts via <span className="font-mono">/dev/tty</span>, or pass <span className="font-mono">WAZUH_TOKEN_FILE</span> (root, mode 600). Newest first · Expired tokens are hidden and auto-purged after 3 business days.
              </p>
            </div>
            <Button onClick={tokensRes.reload} size="sm" type="button" variant="outline">
              <RefreshCw size={13} />
              Refresh
            </Button>
          </div>

          {isAdmin && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[7rem_6rem_1fr_auto_auto]">
              <input
                aria-label="Token TTL"
                className={`${inputClass} h-9 text-xs`}
                onChange={(e) => setTokenTtl(e.target.value)}
                placeholder="12h"
                value={tokenTtl}
              />
              <input
                aria-label="Token max uses"
                className={`${inputClass} h-9 text-xs`}
                min={0}
                onChange={(e) => setTokenMaxUses(e.target.value)}
                placeholder="Uses (1)"
                type="number"
                value={tokenMaxUses}
              />
              <input
                aria-label="Token description"
                className={`${inputClass} h-9 text-xs`}
                onChange={(e) => setTokenDesc(e.target.value)}
                placeholder="Description (e.g. web servers)"
                value={tokenDesc}
              />
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  checked={embedCa}
                  onChange={(e) => setEmbedCa(e.target.checked)}
                  type="checkbox"
                />
                Embed CA
              </label>
              <Button disabled={mintBusy || !hostValid} onClick={() => void mintToken()} size="sm" type="button">
                <Plus size={13} />
                {mintBusy ? "Minting…" : "Mint Token"}
              </Button>
            </div>
          )}

          {mintErr && <ErrorNotice error={mintErr} />}
          {mintMsg && (
            <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200" role="status">
              {mintMsg}
            </div>
          )}

          {mintedToken && (
            <div className="space-y-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-xs">
              <p className="text-amber-200">
                Wazuh only returns this token once. Copy it now and paste it when the install script prompts for the token.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label="Minted enrollment token"
                  autoComplete="off"
                  className={`${inputClass} h-8 min-w-[14rem] flex-1 font-mono text-xs`}
                  readOnly
                  type={showMintedToken ? "text" : "password"}
                  value={mintedToken}
                />
                <Button
                  className="h-8 px-2.5 text-xs"
                  onClick={() => setShowMintedToken((prev) => !prev)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {showMintedToken ? <EyeOff size={12} /> : <Eye size={12} />}
                  {showMintedToken ? "Hide" : "Show"}
                </Button>
                <Button
                  className="h-8 px-2.5 text-xs"
                  onClick={() => void copyMintedToken()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {mintedCopyState === "copied" ? <Check className="text-emerald-300" size={12} /> : <Copy size={12} />}
                  {mintedCopyState === "copied"
                    ? "Copied"
                    : mintedCopyState === "failed"
                      ? "Copy failed"
                      : "Copy token"}
                </Button>
                <Button
                  className="h-8 px-2.5 text-xs text-rose-300 hover:bg-rose-500/15"
                  onClick={() => {
                    setMintedToken(null);
                    setShowMintedToken(false);
                    setMintedCopyState("idle");
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <X size={12} />
                  Clear
                </Button>
              </div>
            </div>
          )}

          {(tokensRes.data?.tokens.length ?? 0) > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-1.5">Agent</th>
                    <th className="px-3 py-1.5">ID / Desc</th>
                    <th className="px-3 py-1.5">Address</th>
                    <th className="px-3 py-1.5">Uses</th>
                    <th className="px-3 py-1.5">Expires</th>
                    <th className="px-3 py-1.5">Status</th>
                    <th className="px-3 py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {tokensRes.data?.tokens.map((tk) => (
                    <tr key={tk.id}>
                      <td className="px-3 py-1.5">
                        {tk.agentName ? (
                          <span className="rounded bg-[#0047af]/25 border border-[#59cbe8]/30 px-1.5 py-0.5 font-mono text-[11px] text-[#cfe8ff]">
                            {tk.agentName}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-foreground">
                        {tk.note ? `${tk.note} (${tk.id.slice(0, 8)})` : tk.id.slice(0, 12)}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-muted-foreground">{tk.address}</td>
                      <td className="px-3 py-1.5 tabular-nums text-muted-foreground">
                        {tk.uses ?? 0}/{tk.max_uses ? tk.max_uses : "∞"}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums text-muted-foreground">
                        {formatTime(tk.expires)}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge
                          tone={
                            tk.status === "expired"
                              ? "red"
                              : tk.status === "used"
                                ? "amber"
                                : "green"
                          }
                        >
                          {tk.status === "expired"
                            ? "Expired"
                            : tk.status === "used"
                              ? "Used"
                              : "Active"}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {isAdmin && (
                          <button
                            aria-label={`Revoke token ${tk.id}`}
                            className="cursor-pointer rounded px-2 py-0.5 text-rose-300 hover:bg-rose-500/15"
                            disabled={mintBusy}
                            onClick={() => void revokeToken(tk.id)}
                            type="button"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Deployment Checklist & Warnings */}
      <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs text-amber-100">
        <p className="flex items-center gap-1.5 font-semibold text-amber-200">
          <ShieldAlert size={14} />
          Deployment Checklist &amp; Warnings
        </p>
        <ul className="list-disc space-y-1 pl-5 text-amber-100/90">
          <li>
            <strong>Order matters:</strong> Run <strong>Step 1 (Wazuh Agent)</strong> and wait for{" "}
            <span className="font-mono text-emerald-200">[OK] Connected to Wazuh Manager</span> BEFORE running the optional Metrics Collector.
          </li>
          {isV5 ? (
            <li>
              <strong>Wazuh 5.x connectivity:</strong> Ensure TCP <strong>1517</strong> (HTTPS) is reachable directly from the target host to the Manager. The Manager&apos;s <span className="font-mono">remoted</span> certificate SAN must include <span className="font-mono text-white">{effectiveHost || "<host>"}</span> (configured via <span className="font-mono">WAZUH_MANAGER_EXTRA_SANS</span>).
            </li>
          ) : (
            hostIsHostname && (
              <li>
                <strong>Network warning (4.x):</strong> Agents connect directly over raw <strong>TCP 1514 &amp; 1515</strong> (NOT HTTPS 443 through Nginx Proxy Manager). If{" "}
                <span className="font-mono text-white">{effectiveHost}</span> resolves to a reverse proxy instead of the Wazuh Manager, enter the Manager&apos;s direct IP above.
              </li>
            )
          )}
          {!isV5 && trimmedGroup && (
            <li>
              <strong>Group warning (4.x):</strong> Confirm group{" "}
              <span className="font-mono text-white">{trimmedGroup}</span> exists in{" "}
              <strong>Groups &amp; Config</strong> before enrolling.
            </li>
          )}
        </ul>
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist">
        {(
          [
            ["ubuntu", "Ubuntu / Debian"],
            ["rhel", "RHEL / Rocky / Alma"],
            ["windows", "Windows (PowerShell)"],
            ["macos", "macOS"],
          ] as const
        ).map(([id, label]) => (
          <Button
            aria-selected={osTab === id}
            key={id}
            onClick={() => setOsTab(id)}
            role="tab"
            size="sm"
            type="button"
            variant={osTab === id ? "default" : "outline"}
          >
            {label}
          </Button>
        ))}
      </div>

      {osTab === "ubuntu" && (
        <CopyBlock
          command={linuxInstallCommand(effectiveHost, effectiveVersion, options)}
          download={{
            filename: "pace-wazuh-agent.sh",
            content: linuxInstallScript(effectiveHost, effectiveVersion, options),
          }}
          hint="Fix the invalid field above to generate the Ubuntu / Debian install script."
          title="Step 1: Install & Verify Wazuh Agent (Ubuntu / Debian APT)"
        />
      )}
      {osTab === "rhel" && (
        <CopyBlock
          command={rhelInstallCommand(effectiveHost, effectiveVersion, options)}
          download={{
            filename: "pace-wazuh-agent.sh",
            content: rhelInstallScript(effectiveHost, effectiveVersion, options),
          }}
          hint="Fix the invalid field above to generate the RHEL / Rocky / Alma install script."
          title="Step 1: Install & Verify Wazuh Agent (RHEL / Rocky / Alma YUM / DNF)"
        />
      )}
      {osTab === "windows" && (
        <CopyBlock
          command={windowsInstallCommand(effectiveHost, effectiveVersion, options)}
          hint="Windows requires a valid Manager host and exact x.y.z version."
          title="Step 1: Install & Verify Wazuh Agent (Windows PowerShell as Administrator)"
        />
      )}
      {osTab === "macos" && (
        <CopyBlock
          command={macosInstallCommand(effectiveHost, effectiveVersion, options)}
          download={{
            filename: "pace-wazuh-agent.sh",
            content: macosInstallScript(effectiveHost, effectiveVersion, options),
          }}
          hint="macOS requires a valid Manager host and exact x.y.z version."
          title="Step 1: Install & Verify Wazuh Agent (macOS Apple Silicon / Intel)"
        />
      )}

      {metricsCollector && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-[#0b1626]/90 px-4 py-2.5 text-xs">
          <span className="text-muted-foreground">
            The metrics script is never embedded with secrets — paste the token when prompted via{" "}
            <span className="font-mono text-foreground">/dev/tty</span> or pass{" "}
            <span className="font-mono text-foreground">PACE_METRICS_TOKEN_FILE</span> (root, mode 600).
          </span>
          <Button
            className="h-7 shrink-0 px-2.5 text-xs"
            onClick={() => void copyMetricsToken()}
            size="sm"
            type="button"
            variant="outline"
          >
            {metricsCopyState === "copied" ? <Check className="text-emerald-300" size={12} /> : <Copy size={12} />}
            {metricsCopyState === "copied"
              ? "Copied"
              : metricsCopyState === "failed"
                ? "Copy failed"
                : "Copy metrics token"}
          </Button>
        </div>
      )}

      {(osTab === "ubuntu" || osTab === "rhel") && (
        <CopyBlock
          command={linuxMetricsCollectorCommand(metricsOptions)}
          download={{
            filename: "pace-metrics.sh",
            content: linuxMetricsCollectorScript(metricsOptions),
          }}
          hint="Configure APP_BASE_URL/ALLOWED_ORIGIN and sign in as ADMIN to include direct 1-minute HTTPS telemetry settings."
          title="Step 2 (Recommended — Run after Step 1): PACE Host Metrics Collector (1m live CPU / RAM / Disk)"
        />
      )}
      {osTab === "windows" && (
        <CopyBlock
          command={windowsMetricsCollectorCommand(metricsOptions)}
          hint="Sign in as ADMIN with APP_BASE_URL/ALLOWED_ORIGIN configured to generate the Windows Scheduled Task collector."
          title="Step 2 (Recommended — Run after Step 1): PACE Host Metrics Collector (Windows Scheduled Task 60s)"
        />
      )}
      {osTab === "macos" && (
        <CopyBlock
          command={macosMetricsCollectorCommand(metricsOptions)}
          download={{
            filename: "pace-metrics.sh",
            content: macosMetricsCollectorScript(metricsOptions),
          }}
          hint="Sign in as ADMIN with APP_BASE_URL/ALLOWED_ORIGIN configured to generate the macOS launchd collector."
          title="Step 2 (Recommended — Run after Step 1): PACE Host Metrics Collector (macOS launchd 60s)"
        />
      )}
    </div>
  );
}

function AgentInspectorDrawer({
  agentId,
  groups,
  isAdmin,
  onAction,
  onClose,
}: {
  agentId: string;
  groups: WazuhGroup[];
  isAdmin: boolean;
  onAction: (body: Record<string, unknown>, okMessage: string) => Promise<void>;
  onClose: () => void;
}) {
  const detail = useResource<AgentDetailPayload>(`/api/soc/agents/${encodeURIComponent(agentId)}`);
  const [groupToAdd, setGroupToAdd] = useState("");
  const agent = detail.data?.agent;
  const hw = detail.data?.hardware ?? {};
  const osInfo = detail.data?.os ?? {};
  const cpu = (hw.cpu as { name?: string; cores?: number } | undefined) ?? {};
  const ram = (hw.ram as { total?: number; usage?: number } | undefined) ?? {};

  const assignedGroups = agent?.group ?? [];
  const availableToAssign = groups.filter((g) => !assignedGroups.includes(g.name));

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]">
      <button aria-label="Close inspector backdrop" className="absolute inset-0 cursor-default" onClick={onClose} type="button" />
      <aside className="relative z-10 flex h-full w-[min(94vw,28rem)] flex-col overflow-hidden border-l border-border bg-[#0d1826] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#59cbe8]">#{agentId}</span>
              {agent && <Badge tone={statusTone(agent.status)}>{agent.status ?? "unknown"}</Badge>}
            </div>
            <h2 className="mt-1 truncate font-display text-xl font-semibold text-white">
              {agent?.name ?? "Loading agent…"}
            </h2>
            <p className="font-mono text-xs text-muted-foreground">{agent?.ip ?? "—"}</p>
          </div>
          <button
            aria-label="Close inspector"
            className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
            onClick={onClose}
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {detail.loading && !detail.data ? (
            <Skeleton rows={5} />
          ) : (
            <>
              {/* Metrics */}
              {detail.data?.metrics && (
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ["CPU", detail.data.metrics.cpu],
                    ["RAM", detail.data.metrics.memory],
                    ["Disk", detail.data.metrics.storage],
                  ].map(([label, val]) => (
                    <div className="rounded-lg border border-border bg-white/[0.03] px-3 py-2 text-center" key={label as string}>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                      <p className="mt-0.5 font-display text-lg font-semibold tabular-nums text-foreground">
                        {typeof val === "number" ? `${val}%` : "—"}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* System Info */}
              <section className="space-y-2 rounded-xl border border-border bg-white/[0.02] p-3.5 text-xs">
                <h3 className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  <Server size={13} /> System &amp; Hardware
                </h3>
                <dl className="grid grid-cols-[6rem_1fr] gap-y-1.5">
                  <dt className="text-muted-foreground">OS</dt>
                  <dd className="text-foreground">{String((osInfo.os as { name?: string } | undefined)?.name ?? agent?.os?.name ?? "—")}</dd>
                  <dt className="text-muted-foreground">CPU</dt>
                  <dd className="text-foreground">{cpu.name ? `${cpu.name}${cpu.cores ? ` (${cpu.cores} cores)` : ""}` : "—"}</dd>
                  <dt className="text-muted-foreground">RAM</dt>
                  <dd className="text-foreground">{ram.total ? `${(ram.total / 1024 / 1024).toFixed(1)} GB` : "—"}</dd>
                  <dt className="text-muted-foreground">Version</dt>
                  <dd className="font-mono text-foreground">{agent?.version ?? "—"}</dd>
                  <dt className="text-muted-foreground">Keep-alive</dt>
                  <dd className="text-foreground">{formatTime(agent?.lastKeepAlive)}</dd>
                </dl>
              </section>

              {/* Group Membership */}
              <section className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  Groups
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {assignedGroups.length === 0 ? (
                    <span className="text-xs text-muted-foreground">No groups assigned.</span>
                  ) : (
                    assignedGroups.map((g) => (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-white/[0.05] px-2 py-1 text-xs" key={g}>
                        {g}
                        {isAdmin && g !== "default" && (
                          <button
                            aria-label={`Remove ${g}`}
                            className="cursor-pointer text-muted-foreground hover:text-rose-300"
                            onClick={() =>
                              void onAction(
                                { action: "remove-group", agentId, groupId: g },
                                `Removed #${agentId} from "${g}".`,
                              ).then(() => detail.reload())
                            }
                            type="button"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </span>
                    ))
                  )}
                </div>
                {isAdmin && availableToAssign.length > 0 && (
                  <div className="flex gap-2">
                    <Select
                      aria-label="Add to group"
                      empty="Select group…"
                      onChange={(e) => setGroupToAdd(e.target.value)}
                      options={availableToAssign.map((g) => ({ value: g.name, label: g.name }))}
                      value={groupToAdd}
                    />
                    <Button
                      disabled={!groupToAdd}
                      onClick={() => {
                        const target = groupToAdd;
                        setGroupToAdd("");
                        void onAction(
                          { action: "assign-group", agentId, groupId: target },
                          `Assigned #${agentId} to "${target}".`,
                        ).then(() => detail.reload());
                      }}
                      size="sm"
                      type="button"
                    >
                      Add
                    </Button>
                  </div>
                )}
              </section>

              {/* Listening Ports */}
              {(detail.data?.ports.length ?? 0) > 0 && (
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    <Network size={13} /> Open Ports ({detail.data?.ports.length})
                  </h3>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-border">
                    <table className="w-full text-left text-xs">
                      <tbody className="divide-y divide-white/[0.06]">
                        {detail.data?.ports.slice(0, 15).map((p, idx) => {
                          const local = (p.local as { ip?: string; port?: number } | undefined) ?? {};
                          return (
                            <tr key={idx}>
                              <td className="px-2.5 py-1.5 font-mono text-[#59cbe8]">{String(p.protocol ?? "")}/{local.port ?? "—"}</td>
                              <td className="px-2.5 py-1.5 text-muted-foreground">{String(p.process ?? "—")}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Packages */}
              {(detail.data?.packages.length ?? 0) > 0 && (
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    <HardDrive size={13} /> Packages ({detail.data?.packages.length} shown)
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {detail.data?.packages.slice(0, 16).map((pkg, idx) => (
                      <span className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground" key={idx}>
                        {String(pkg.name ?? "")}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Quick Links */}
              <div className="grid grid-cols-2 gap-2">
                <Link
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-between")}
                  href={`/soc/logs?agent=${encodeURIComponent(agentId)}`}
                >
                  <span>View Logs</span>
                  <ExternalLink size={12} />
                </Link>
                <Link
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-between")}
                  href="/soc/vulnerabilities"
                >
                  <span>Vulnerabilities</span>
                  <ExternalLink size={12} />
                </Link>
              </div>
            </>
          )}
        </div>

        {isAdmin && agent && (
          <div className="flex items-center gap-2 border-t border-border bg-[#0b1320] p-4">
            <Button
              className="flex-1"
              onClick={() =>
                void onAction(
                  { action: "restart", agentId },
                  `Restart requested for ${agent.name} (#${agentId}).`,
                )
              }
              size="sm"
              type="button"
            >
              <RotateCw size={14} />
              Restart Agent
            </Button>
            {agentId !== "000" && (
              <Button
                onClick={() => {
                  if (window.confirm(`Delete agent ${agent.name} (#${agentId})?`)) {
                    void onAction(
                      { action: "delete", agentId },
                      `Deleted agent ${agent.name} (#${agentId}).`,
                    ).then(onClose);
                  }
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2 className="text-rose-300" size={14} />
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
