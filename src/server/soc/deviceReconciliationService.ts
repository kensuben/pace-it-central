import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { getWazuhManagerHost } from "@/lib/env";
import { isValidAgentId } from "@/lib/security";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import { buildAgentIdFilter } from "./alertStreamService";
import { indexerSearch } from "./indexerClient";
import { getAgentMetrics, type AgentMetrics } from "./syscollectorService";
import { getVulnerabilities } from "./vulnerabilityService";
import {
  asText,
  getWazuhManagerSettings,
  loadIntegration,
  mapWithConcurrency,
  wazuhFetch,
  WazuhError,
  type WazuhAgent,
  type WazuhList,
} from "./wazuhClient";

// ---------------------------------------------------------------- pure matching

export type AutoMatchMethod = "MAC" | "IP" | "HOSTNAME";

export interface MatchDevice {
  id: string;
  hostname: string;
  managementIp?: string | null;
  macAddresses?: string[];
}

export interface MatchAgent {
  id: string;
  name: string;
  ip?: string | null;
  macAddresses?: string[];
}

export interface ExistingLink {
  deviceInstanceId: string;
  wazuhAgentId: string;
}

export interface SuggestedMatch extends ExistingLink {
  matchMethod: AutoMatchMethod;
  matchedValue: string;
}

export function normalizeMac(value: string | null | undefined): string | null {
  const hex = (value ?? "").replace(/[\s:.-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{12}$/.test(hex) || /^(0{12}|f{12})$/.test(hex)) return null;
  return hex.match(/../g)!.join(":");
}

/** Wazuh reports "any" or loopback for agents without a usable address; those never identify a device. */
export function normalizeIp(value: string | null | undefined): string | null {
  const ip = (value ?? "").trim().toLowerCase().split("/")[0];
  if (!ip || ip === "any" || ip === "::1" || ip === "0.0.0.0" || ip.startsWith("127.")) return null;
  return /^[\d.]+$/.test(ip) || ip.includes(":") ? ip : null;
}

/** Lower-cased short name: "SRV01.corp.example" and "srv01" are the same host. */
export function normalizeHostname(value: string | null | undefined): string | null {
  const name = (value ?? "").trim().toLowerCase().replace(/\.+$/, "");
  if (!name || name === "localhost") return null;
  if (/^[\d.]+$/.test(name)) return null;
  return name.split(".")[0] || null;
}

/** Only explicitly labelled values ("MAC: aa:bb:..."), so a neighbour's address in prose is not picked up. */
export function macsFromNotes(notes: string | null | undefined): string[] {
  const pattern = /\bMAC(?:\s+address)?\s*[:=]\s*((?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})\b/gi;
  return [...(notes ?? "").matchAll(pattern)].map((match) => match[1]);
}

const MATCHERS: {
  method: AutoMatchMethod;
  device: (d: MatchDevice) => (string | null)[];
  agent: (a: MatchAgent) => (string | null)[];
}[] = [
  {
    method: "MAC",
    device: (d) => (d.macAddresses ?? []).map(normalizeMac),
    agent: (a) => (a.macAddresses ?? []).map(normalizeMac),
  },
  { method: "IP", device: (d) => [normalizeIp(d.managementIp)], agent: (a) => [normalizeIp(a.ip)] },
  { method: "HOSTNAME", device: (d) => [normalizeHostname(d.hostname)], agent: (a) => [normalizeHostname(a.name)] },
];

function indexByKey<T>(items: T[], keys: (item: T) => (string | null)[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const item of items) {
    for (const key of new Set(keys(item))) {
      if (key) index.set(key, [...(index.get(key) ?? []), item]);
    }
  }
  return index;
}

/**
 * MAC, then IP, then hostname. Each device and agent is used at most once, and a
 * value shared by several devices or agents is skipped rather than guessed.
 */
export function computeSuggestedMatches(
  devices: MatchDevice[],
  agents: MatchAgent[],
  existingLinks: ExistingLink[],
): SuggestedMatch[] {
  const usedDevices = new Set(existingLinks.map((l) => l.deviceInstanceId));
  const usedAgents = new Set(existingLinks.map((l) => l.wazuhAgentId));
  const matches: SuggestedMatch[] = [];

  for (const matcher of MATCHERS) {
    const byDevice = indexByKey(
      devices.filter((d) => !usedDevices.has(d.id)),
      matcher.device,
    );
    const byAgent = indexByKey(
      agents.filter((a) => !usedAgents.has(a.id)),
      matcher.agent,
    );
    for (const [value, [device, ...otherDevices]] of byDevice) {
      const [agent, ...otherAgents] = byAgent.get(value) ?? [];
      if (!agent || otherDevices.length || otherAgents.length) continue;
      if (usedDevices.has(device.id) || usedAgents.has(agent.id)) continue;
      usedDevices.add(device.id);
      usedAgents.add(agent.id);
      matches.push({ deviceInstanceId: device.id, wazuhAgentId: agent.id, matchMethod: matcher.method, matchedValue: value });
    }
  }
  return matches;
}

/** Unlinked agents sharing no MAC, IP or hostname with any Digital Twin device. */
export function findShadowItAgents<T extends MatchAgent>(
  devices: MatchDevice[],
  agents: T[],
  existingLinks: ExistingLink[],
): T[] {
  const linked = new Set(existingLinks.map((l) => l.wazuhAgentId));
  const known = MATCHERS.map((m) => new Set(devices.flatMap(m.device).filter(Boolean)));
  return agents.filter(
    (agent) => !linked.has(agent.id) && !MATCHERS.some((m, i) => m.agent(agent).some((key) => key && known[i].has(key))),
  );
}

// ---------------------------------------------------------------- loading

const PAGE_SIZE = 500;
const MAX_AGENTS = 5000;
const VULN_LOOKUP_CAP = 100;

export interface Actor {
  id: string;
  username: string;
}

/** All agents except 000, which is the Manager itself (its version guides enrollment). */
async function fetchAgents(): Promise<{ agents: WazuhAgent[]; managerVersion: string | null }> {
  const all: WazuhAgent[] = [];
  for (let offset = 0; offset < MAX_AGENTS; offset += PAGE_SIZE) {
    const result = await wazuhFetch<WazuhList<WazuhAgent>>(`/agents?limit=${PAGE_SIZE}&offset=${offset}`);
    const items = result.data?.affected_items ?? [];
    all.push(...items);
    if (items.length < PAGE_SIZE) break;
  }
  const manager = all.find((a) => a.id === "000");
  let managerVersion = /\d+\.\d+\.\d+/.exec(manager?.version ?? "")?.[0] ?? null;
  if (!managerVersion) {
    const info = await wazuhFetch<WazuhList<{ version?: string }>>("/manager/info").catch(() => null);
    const rawInfoVersion = info?.data?.affected_items?.[0]?.version;
    managerVersion = /\d+\.\d+\.\d+/.exec(rawInfoVersion ?? "")?.[0] ?? null;
  }
  return {
    agents: all.filter((a) => a.id !== "000" && isValidAgentId(a.id)),
    managerVersion,
  };
}

interface IndexedNetifaceDoc {
  mac?: string;
  host?: { mac?: string | string[] };
  interface?: { mac?: string };
}

async function agentMacs(agentId: string): Promise<string[]> {
  const macs = new Set<string>();
  try {
    const response = await indexerSearch<IndexedNetifaceDoc>("wazuh-states-inventory-interfaces*", {
      size: 50,
      query: buildAgentIdFilter(agentId),
    });
    for (const { _source } of response.hits?.hits ?? []) {
      const candidates = [
        _source.mac,
        _source.interface?.mac,
        ...(Array.isArray(_source.host?.mac) ? _source.host.mac : [_source.host?.mac]),
      ];
      for (const candidate of candidates) {
        const normalized = normalizeMac(candidate);
        if (normalized) macs.add(normalized);
      }
    }
  } catch {
    // Indexer unavailable or unmocked: fall back to Manager syscollector API.
  }
  try {
    const result = await wazuhFetch<WazuhList<{ mac?: string }>>(`/syscollector/${agentId}/netiface`);
    for (const item of result.data?.affected_items ?? []) {
      const normalized = normalizeMac(item.mac);
      if (normalized) macs.add(normalized);
    }
  } catch {
    // No inventory for this agent: IP and hostname matching still apply.
  }
  return [...macs];
}

/** Interface inventory costs one request per agent, so it is read only when a device can use it. */
async function withMacs(agents: WazuhAgent[], devices: MatchDevice[]): Promise<(WazuhAgent & MatchAgent)[]> {
  if (!devices.some((d) => d.macAddresses?.length)) return agents;
  return mapWithConcurrency(agents, 5, async (agent) => ({ ...agent, macAddresses: await agentMacs(agent.id) }));
}

const deviceSelect = {
  id: true,
  scenarioId: true,
  hostname: true,
  displayName: true,
  managementIp: true,
  status: true,
  notes: true,
  floorId: true,
  model: { select: { category: true } },
  scenario: { select: { name: true, type: true } },
  building: { select: { code: true } },
  floor: { select: { code: true } },
  zone: { select: { code: true } },
  rack: { select: { code: true } },
} satisfies Prisma.DeviceInstanceSelect;

type DeviceRow = Prisma.DeviceInstanceGetPayload<{ select: typeof deviceSelect }>;

export interface DeviceSummary {
  id: string;
  scenarioId: string;
  scenarioName: string;
  floorId: string;
  hostname: string;
  displayName: string;
  managementIp: string | null;
  category: string;
  status: string;
  locationLabel: string;
}

function summarizeDevice(row: DeviceRow): DeviceSummary {
  return {
    id: row.id,
    scenarioId: row.scenarioId,
    scenarioName: row.scenario.name,
    floorId: row.floorId,
    hostname: row.hostname,
    displayName: row.displayName,
    managementIp: row.managementIp,
    category: row.model.category,
    status: row.status,
    locationLabel: [row.building.code, row.floor.code, row.zone?.code, row.rack?.code].filter(Boolean).join(" / "),
  };
}

function toMatchDevice(row: DeviceRow): MatchDevice {
  return { id: row.id, hostname: row.hostname, managementIp: row.managementIp, macAddresses: macsFromNotes(row.notes) };
}

/**
 * Scenarios are clones of the same hardware, so automatic matching uses the BASELINE
 * (as-built) scenario when there is one; otherwise every scenario.
 */
async function loadDevices(db: Prisma.TransactionClient) {
  const all = await db.deviceInstance.findMany({
    where: { status: { not: "RETIRED" } },
    select: deviceSelect,
    orderBy: { hostname: "asc" },
  });
  const baseline = all.filter((d) => d.scenario.type === "BASELINE");
  return { all, candidates: baseline.length ? baseline : all };
}

function wazuhMessage(error: unknown): string {
  return error instanceof WazuhError ? error.message : "Wazuh Manager could not be queried.";
}

async function tryFetchAgents() {
  try {
    return { ...(await fetchAgents()), available: true, error: null };
  } catch (error) {
    return { agents: [] as WazuhAgent[], managerVersion: null, available: false, error: wazuhMessage(error) };
  }
}

async function managerHost(): Promise<string | null> {
  const stored = asText((await loadIntegration("wazuh"))?.config.managerHost);
  const explicit = stored ?? getWazuhManagerHost();
  if (explicit) return explicit;
  const settings = await getWazuhManagerSettings();
  if (!settings) return null;
  try {
    const host = new URL(settings.url).hostname;
    return host === "localhost" || host.startsWith("127.") ? null : host;
  } catch {
    return null;
  }
}

export interface VulnSummary {
  total: number;
  bySeverity: Record<string, number>;
}

async function vulnSummary(agentId: string): Promise<VulnSummary | null> {
  try {
    const result = await getVulnerabilities({ agentId, limit: 1 });
    return { total: result.total, bySeverity: result.stats };
  } catch {
    return null;
  }
}

async function metricsByAgent(agentId?: string): Promise<Map<string, AgentMetrics>> {
  try {
    return new Map((await getAgentMetrics(agentId)).map((m) => [m.agentId, m]));
  } catch {
    return new Map();
  }
}

function agentView(agent: WazuhAgent) {
  return {
    id: agent.id,
    name: agent.name,
    ip: agent.ip ?? null,
    status: agent.status ?? null,
    os: [agent.os?.name, agent.os?.version].filter(Boolean).join(" ") || null,
    version: agent.version ?? null,
    lastKeepAlive: agent.lastKeepAlive ?? null,
  };
}

export type AgentView = ReturnType<typeof agentView>;

export async function listDeviceLinksSnapshot() {
  const db = getPrismaClient();
  const [links, devices, wazuh, host] = await Promise.all([
    db.deviceSocLink.findMany({ include: { deviceInstance: { select: deviceSelect } }, orderBy: { createdAt: "desc" } }),
    loadDevices(db),
    tryFetchAgents(),
    managerHost(),
  ]);

  const agentsById = new Map(wazuh.agents.map((a) => [a.id, a]));
  const metrics = wazuh.available && links.length ? await metricsByAgent() : new Map<string, AgentMetrics>();
  const vulns = new Map<string, VulnSummary | null>();
  if (wazuh.available) {
    await mapWithConcurrency(links.slice(0, VULN_LOOKUP_CAP), 5, async (link) => {
      vulns.set(link.wazuhAgentId, await vulnSummary(link.wazuhAgentId));
    });
  }

  const linked = links.map((link) => {
    const agent = agentsById.get(link.wazuhAgentId);
    const usage = metrics.get(link.wazuhAgentId);
    return {
      id: link.id,
      matchMethod: link.matchMethod,
      wazuhAgentId: link.wazuhAgentId,
      device: summarizeDevice(link.deviceInstance),
      agent: agent ? agentView(agent) : null,
      cachedAgentName: link.wazuhAgentName,
      cachedAgentIp: link.wazuhAgentIp,
      cachedStatus: link.agentStatus,
      lastSyncedAt: link.lastSyncedAt?.toISOString() ?? null,
      metrics: usage ? { cpu: usage.cpu, memory: usage.memory, storage: usage.storage } : null,
      vulnerabilities: vulns.get(link.wazuhAgentId) ?? null,
    };
  });

  const linkedDeviceIds = new Set(links.map((l) => l.deviceInstanceId));
  const linkedAgentIds = new Set(links.map((l) => l.wazuhAgentId));
  const unmatchedDevices = devices.candidates.filter((d) => !linkedDeviceIds.has(d.id)).map(summarizeDevice);

  const allDevices = devices.all.map(toMatchDevice);
  const enriched = await withMacs(
    wazuh.agents.filter((a) => !linkedAgentIds.has(a.id)),
    allDevices,
  );
  const shadow = findShadowItAgents(allDevices, enriched, links);
  const shadowIds = new Set(shadow.map((a) => a.id));
  const suggestions = computeSuggestedMatches(devices.candidates.map(toMatchDevice), enriched, links);

  return {
    linked,
    unmatchedDevices,
    shadowItAgents: shadow.map(agentView),
    /** Unlinked agents that do resemble a Twin device: awaiting auto-match or a manual decision. */
    pendingAgents: enriched
      .filter((a) => !shadowIds.has(a.id))
      .map((a) => ({ ...agentView(a), suggestion: suggestions.find((s) => s.wazuhAgentId === a.id) ?? null })),
    /** Choices for the manual link dialog. */
    devices: devices.all.map(summarizeDevice),
    agents: wazuh.agents.map(agentView),
    stats: {
      linked: linked.length,
      unmatchedDevices: unmatchedDevices.length,
      shadowIt: wazuh.available ? shadow.length : null,
      wazuhOnline: wazuh.available ? wazuh.agents.filter((a) => a.status === "active").length : null,
      totalAgents: wazuh.available ? wazuh.agents.length : null,
    },
    wazuhAvailable: wazuh.available,
    wazuhError: wazuh.error,
    enrollment: { managerHost: host, managerVersion: wazuh.managerVersion },
  };
}

export type DeviceLinksSnapshot = Awaited<ReturnType<typeof listDeviceLinksSnapshot>>;

// ---------------------------------------------------------------- mutations

function audit(
  db: Prisma.TransactionClient,
  actor: Actor,
  action: string,
  entityId: string,
  scenarioId: string | null,
  change: { before?: object; after?: object },
) {
  return db.auditLog.create({
    data: {
      actorId: actor.username.slice(0, 128),
      actorUserId: actor.id,
      action,
      entityType: "DeviceSocLink",
      entityId,
      scenarioId,
      beforeJson: change.before as Prisma.InputJsonValue | undefined,
      afterJson: change.after as Prisma.InputJsonValue | undefined,
    },
  });
}

function agentCache(agent: (WazuhAgent & MatchAgent) | undefined) {
  if (!agent) return {};
  return {
    wazuhAgentName: agent.name || null,
    wazuhAgentIp: agent.ip ?? null,
    wazuhAgentMac: normalizeMac(agent.macAddresses?.[0]),
    agentStatus: agent.status ?? null,
    lastSyncedAt: new Date(),
  };
}

function linkRecord(link: { deviceInstanceId: string; wazuhAgentId: string; matchMethod: string }) {
  return { deviceInstanceId: link.deviceInstanceId, wazuhAgentId: link.wazuhAgentId, matchMethod: link.matchMethod };
}

export async function autoReconcileDevices(actor: Actor) {
  const db = getPrismaClient();
  const wazuh = await tryFetchAgents();
  if (!wazuh.available) throw new AppError("WAZUH_UNAVAILABLE", wazuh.error ?? "Wazuh is unavailable.", 503);
  const agents = await withMacs(wazuh.agents, (await loadDevices(db)).candidates.map(toMatchDevice));
  const agentsById = new Map(agents.map((a) => [a.id, a]));

  return db.$transaction(async (tx) => {
    const [existing, devices] = await Promise.all([tx.deviceSocLink.findMany(), loadDevices(tx)]);
    const matches = computeSuggestedMatches(devices.candidates.map(toMatchDevice), agents, existing);
    const scenarioByDevice = new Map(devices.candidates.map((d) => [d.id, d.scenarioId]));
    for (const match of matches) {
      const record = linkRecord(match);
      const link = await tx.deviceSocLink.create({
        data: { ...record, ...agentCache(agentsById.get(match.wazuhAgentId)) },
      });
      await audit(tx, actor, "SOC_DEVICE_AUTO_LINKED", link.id, scenarioByDevice.get(match.deviceInstanceId) ?? null, {
        after: { ...record, matchedValue: match.matchedValue },
      });
    }
    return { created: matches.length, matches };
  });
}

export const linkDeviceSchema = z.object({
  deviceInstanceId: z.string().min(1).max(64),
  wazuhAgentId: z.string().refine(isValidAgentId, "Invalid Wazuh agent ID."),
});

export async function linkDeviceManually(deviceInstanceId: string, wazuhAgentId: string, actor: Actor) {
  if (!isValidAgentId(wazuhAgentId) || wazuhAgentId === "000") {
    throw new AppError("INVALID_AGENT_ID", "Invalid Wazuh agent ID.", 400);
  }
  const db = getPrismaClient();
  const wazuh = await tryFetchAgents();
  const found = wazuh.agents.find((a) => a.id === wazuhAgentId);
  // With Wazuh down the link is still recorded; with it up the agent must exist.
  if (wazuh.available && !found) {
    throw new AppError("AGENT_NOT_FOUND", `Wazuh agent ${wazuhAgentId} does not exist.`, 404);
  }
  const agent = found && { ...found, macAddresses: await agentMacs(found.id) };

  return db.$transaction(async (tx) => {
    const device = await tx.deviceInstance.findUnique({
      where: { id: deviceInstanceId },
      select: { id: true, scenarioId: true },
    });
    if (!device) throw new AppError("DEVICE_NOT_FOUND", "Device was not found.", 404);
    const where = { OR: [{ deviceInstanceId }, { wazuhAgentId }] };
    const stale = await tx.deviceSocLink.findMany({ where });
    if (stale.length) await tx.deviceSocLink.deleteMany({ where });
    const record = linkRecord({ deviceInstanceId, wazuhAgentId, matchMethod: "MANUAL" });
    const link = await tx.deviceSocLink.create({ data: { ...record, ...agentCache(agent) } });
    await audit(tx, actor, "SOC_DEVICE_LINKED", link.id, device.scenarioId, {
      before: stale.length ? { replaced: stale.map(linkRecord) } : undefined,
      after: record,
    });
    return { id: link.id, ...record };
  });
}

export async function unlinkDevice(linkId: string, actor: Actor) {
  return getPrismaClient().$transaction(async (tx) => {
    const link = await tx.deviceSocLink.findUnique({
      where: { id: linkId },
      include: { deviceInstance: { select: { scenarioId: true } } },
    });
    if (!link) throw new AppError("LINK_NOT_FOUND", "Device link was not found.", 404);
    await tx.deviceSocLink.delete({ where: { id: linkId } });
    await audit(tx, actor, "SOC_DEVICE_UNLINKED", linkId, link.deviceInstance.scenarioId, { before: linkRecord(link) });
    return { id: linkId };
  });
}

// ---------------------------------------------------------------- per-device summary

export async function getSecuritySummaryForDevice(deviceInstanceId: string) {
  const db = getPrismaClient();
  const device = await db.deviceInstance.findUnique({
    where: { id: deviceInstanceId },
    select: { ...deviceSelect, socLink: true },
  });
  if (!device) throw new AppError("DEVICE_NOT_FOUND", "Device was not found.", 404);
  const link = device.socLink;
  const agentId = link?.wazuhAgentId;

  const [openCases, alerts] = await Promise.all([
    db.socCase.count({
      where: {
        status: { notIn: ["RESOLVED", "CLOSED"] },
        OR: [{ deviceInstanceId }, ...(agentId ? [{ alerts: { some: { agentId } } }] : [])],
      },
    }),
    agentId
      ? db.socAlertEvent.findMany({
          where: { agentId },
          orderBy: { occurredAt: "desc" },
          take: 5,
          select: { id: true, ruleDescription: true, ruleLevel: true, severity: true, outcome: true, occurredAt: true },
        })
      : [],
  ]);

  const base = {
    locationLabel: summarizeDevice(device).locationLabel,
    openCases,
    recentAlerts: alerts.map((a) => ({ ...a, occurredAt: a.occurredAt.toISOString() })),
  };
  if (!link || !agentId) {
    return { ...base, linked: false as const, wazuhAvailable: null, wazuhError: null };
  }

  let agent: WazuhAgent | null = null;
  let wazuhError: string | null = null;
  try {
    const result = await wazuhFetch<WazuhList<WazuhAgent>>(`/agents?agents_list=${agentId}`);
    agent = result.data?.affected_items?.[0] ?? null;
    if (!agent) wazuhError = `Agent ${agentId} is no longer registered in Wazuh.`;
  } catch (error) {
    wazuhError = wazuhMessage(error);
  }
  const [metrics, vulnerabilities] = agent
    ? await Promise.all([metricsByAgent(agentId), vulnSummary(agentId)])
    : [new Map<string, AgentMetrics>(), null];
  const usage = metrics.get(agentId);

  return {
    ...base,
    linked: true as const,
    wazuhAvailable: wazuhError === null,
    wazuhError,
    link: { id: link.id, matchMethod: link.matchMethod },
    agent: agent
      ? agentView(agent)
      : {
          id: agentId,
          name: link.wazuhAgentName ?? "",
          ip: link.wazuhAgentIp,
          status: null,
          os: null,
          version: null,
          lastKeepAlive: null,
        },
    cachedStatus: link.agentStatus,
    lastSyncedAt: link.lastSyncedAt?.toISOString() ?? null,
    metrics: usage ? { cpu: usage.cpu, memory: usage.memory, storage: usage.storage } : null,
    vulnerabilities,
  };
}

export type DeviceSecuritySummary = Awaited<ReturnType<typeof getSecuritySummaryForDevice>>;
