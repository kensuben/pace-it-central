#!/usr/bin/env node
/**
 * PACE IT Central — Standalone Linux LAN Discovery Collector (ND-2 / ND-3)
 *
 * Zero external dependencies (Node.js 22+).
 * Claims queued DiscoveryRuns over HTTPS bearer auth, probes strictly within
 * the allowlisted CIDRs (ARP + ICMP + reverse DNS + optional LLDP), uploads
 * checksummed batches, and finalizes honestly with per-source status.
 *
 * Environment variables:
 *   PACE_API_URL          Base URL, e.g. https://itcentral.pace.edu.vn
 *   PACE_DISCOVERY_TOKEN  32+ char collector bearer token
 *   POLL_INTERVAL_MS      Loop delay when not using --once (default 15000)
 *   SCAN_CONCURRENCY      Parallel ICMP/DNS workers (default 16)
 *
 * Flags:
 *   --once   Execute at most one poll/scan cycle and exit
 *   --mock   Generate synthetic MOCK observations for MOCK-mode scopes
 */

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { reverse } from "node:dns/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const API_URL = (process.env.PACE_API_URL ?? "").trim().replace(/\/+$/, "");
const TOKEN = (process.env.PACE_DISCOVERY_TOKEN ?? "").trim();
const POLL_INTERVAL_MS = Math.max(3000, Number(process.env.POLL_INTERVAL_MS) || 15_000);
const SCAN_CONCURRENCY = Math.max(1, Math.min(64, Number(process.env.SCAN_CONCURRENCY) || 16));
const ONCE = process.argv.includes("--once");
const MOCK_MODE = process.argv.includes("--mock");
const CONTRACT_VERSION = 1;
const BATCH_DEVICE_LIMIT = 128;
const MAX_TARGETS = 1024;
const HEARTBEAT_MS = 20_000;

if (!API_URL || !TOKEN) {
  console.error("[ERROR] PACE_API_URL and PACE_DISCOVERY_TOKEN are required.");
  process.exit(1);
}

function canonicalJson(value) {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function contentHash(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function ipv4ToInt(ip) {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIpv4(value) {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ].join(".");
}

function expandCidrs(cidrs, exclusions = []) {
  const excluded = new Set(exclusions);
  const targets = [];
  for (const cidr of cidrs) {
    const [ipStr, prefixStr] = cidr.split("/");
    const base = ipv4ToInt(ipStr);
    const prefix = Number.parseInt(prefixStr, 10);
    if (base === null || !Number.isInteger(prefix) || prefix < 22 || prefix > 32) continue;
    const size = 2 ** (32 - prefix);
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const network = (base & mask) >>> 0;
    const start = prefix <= 30 ? network + 1 : network;
    const end = prefix <= 30 ? network + size - 2 : network + size - 1;
    for (let ipInt = start; ipInt <= end && targets.length < MAX_TARGETS; ipInt += 1) {
      const ip = intToIpv4(ipInt);
      if (!excluded.has(ip)) targets.push(ip);
    }
  }
  return targets;
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function apiPost(path, body) {
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.errors?.[0]?.message ?? `HTTP ${response.status}`;
    throw new Error(`${path} failed: ${message}`);
  }
  return payload?.data ?? null;
}

async function readArpTable() {
  const map = new Map();
  try {
    const { stdout } = await execFileAsync("ip", ["-4", "neigh", "show"], { timeout: 5000 });
    for (const line of stdout.split("\n")) {
      const parts = line.trim().split(/\s+/);
      const ip = parts[0];
      const lladdrIdx = parts.indexOf("lladdr");
      const mac = lladdrIdx >= 0 ? parts[lladdrIdx + 1] : undefined;
      if (ip && ipv4ToInt(ip) !== null && mac && /^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(mac)) {
        map.set(ip, mac.toLowerCase());
      }
    }
    return { status: "COMPLETE", map };
  } catch {
    return { status: "UNAVAILABLE", errorCode: "UNSUPPORTED", map };
  }
}

async function pingHost(ip) {
  try {
    await execFileAsync("ping", ["-c", "1", "-W", "1", ip], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function resolveHostname(ip) {
  try {
    const names = await reverse(ip);
    return names[0] ? String(names[0]).slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

async function readLldpNeighbors() {
  try {
    const { stdout } = await execFileAsync("lldpctl", ["-f", "json"], { timeout: 5000 });
    const parsed = JSON.parse(stdout);
    const entries = parsed?.lldp?.interface ?? [];
    const list = Array.isArray(entries) ? entries : [entries];
    return { status: "COMPLETE", count: list.length };
  } catch {
    return { status: "UNAVAILABLE", errorCode: "UNSUPPORTED", count: 0 };
  }
}

async function scanLive(scope) {
  const targets = expandCidrs(scope.cidrs, scope.exclusions ?? []);
  const alive = new Set();
  const sources = [];

  let icmpOk = 0;
  let icmpErr = 0;
  await mapPool(targets, SCAN_CONCURRENCY, async (ip) => {
    try {
      const reachable = await pingHost(ip);
      if (reachable) alive.add(ip);
      icmpOk += 1;
    } catch {
      icmpErr += 1;
    }
  });
  sources.push({
    source: "ICMP",
    status: icmpErr > 0 && icmpOk === 0 ? "UNAVAILABLE" : icmpErr > 0 ? "PARTIAL" : "COMPLETE",
    ...(icmpErr > 0 && icmpOk === 0 ? { errorCode: "COLLECTION_FAILED" } : {}),
  });

  const arp = await readArpTable();
  sources.push({
    source: "ARP",
    status: arp.status,
    ...(arp.errorCode ? { errorCode: arp.errorCode } : {}),
  });

  const targetSet = new Set(targets);
  for (const ip of arp.map.keys()) {
    if (targetSet.has(ip)) alive.add(ip);
  }

  const nowIso = new Date().toISOString();
  const devices = await mapPool([...alive].sort(), SCAN_CONCURRENCY, async (ip) => {
    const mac = arp.map.get(ip);
    const hostname = await resolveHostname(ip);
    const source = mac ? "ARP" : "ICMP";
    return {
      id: `obs-${ip.replaceAll(".", "-")}`,
      ip,
      ...(hostname ? { hostname } : {}),
      ...(mac ? { mac } : {}),
      seenAt: nowIso,
      source,
      interfaces: [
        {
          id: `if-${ip.replaceAll(".", "-")}-0`,
          name: "eth0",
          ...(mac ? { mac } : {}),
          operationalStatus: "UP",
        },
      ],
    };
  });

  const lldp = await readLldpNeighbors();
  sources.push({
    source: "LLDP",
    status: lldp.status,
    ...(lldp.errorCode ? { errorCode: lldp.errorCode } : {}),
  });

  return { devices, links: [], sources };
}

function scanMock(scope) {
  const targets = expandCidrs(scope.cidrs, scope.exclusions ?? []).slice(0, 4);
  const nowIso = new Date().toISOString();
  const devices = targets.map((ip, idx) => ({
    id: `mock-dev-${idx + 1}`,
    ip,
    hostname: `mock-host-${idx + 1}`,
    mac: `02:00:00:00:00:${String(idx + 1).padStart(2, "0")}`,
    seenAt: nowIso,
    source: "MOCK",
    interfaces: [
      {
        id: `mock-if-${idx + 1}`,
        name: "eth0",
        operationalStatus: "UP",
      },
    ],
  }));
  return {
    devices,
    links: [],
    sources: [{ source: "MOCK", status: "COMPLETE" }],
  };
}

async function processOneClaim() {
  const claim = await apiPost("/api/discovery/collector/claim", {});
  if (!claim) return false;

  console.log(`[INFO] Claimed run=${claim.runId} mode=${claim.scope.mode} cidrs=${claim.scope.cidrs.join(",")}`);
  const heartbeat = setInterval(() => {
    void apiPost("/api/discovery/collector/heartbeat", {
      runId: claim.runId,
      leaseToken: claim.leaseToken,
    }).catch((error) => console.warn(`[WARN] Heartbeat failed: ${error.message}`));
  }, HEARTBEAT_MS);

  try {
    const useMock = claim.scope.mode === "MOCK" || MOCK_MODE;
    if (claim.scope.mode === "LIVE" && MOCK_MODE) {
      throw new Error("Refusing to send --mock evidence to a LIVE scope.");
    }
    const result = useMock ? scanMock(claim.scope) : await scanLive(claim.scope);
    const manifest = [];

    for (let i = 0; i < result.devices.length; i += BATCH_DEVICE_LIMIT) {
      const devicesChunk = result.devices.slice(i, i + BATCH_DEVICE_LIMIT);
      const batchId = randomUUID();
      const payload = {
        batchId,
        contractVersion: CONTRACT_VERSION,
        devices: devicesChunk,
        links: i === 0 ? result.links : [],
      };
      const checksum = contentHash(payload);
      await apiPost("/api/discovery/collector/batches", {
        runId: claim.runId,
        leaseToken: claim.leaseToken,
        ...payload,
      });
      manifest.push({ batchId, checksum });
    }

    const allComplete = result.sources.every((s) => s.status === "COMPLETE" && !s.errorCode);
    const anyUsable = result.sources.some((s) => s.status === "COMPLETE" || s.status === "PARTIAL");
    const status = allComplete ? "SUCCEEDED" : anyUsable ? "PARTIAL" : "FAILED";

    await apiPost("/api/discovery/collector/finalize", {
      runId: claim.runId,
      leaseToken: claim.leaseToken,
      manifest,
      status,
      sources: result.sources,
    });
    console.log(
      `[OK] Finalized run=${claim.runId} status=${status} devices=${result.devices.length} batches=${manifest.length}`,
    );
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

async function main() {
  do {
    try {
      const worked = await processOneClaim();
      if (!worked && ONCE) {
        console.log("[INFO] No queued discovery runs.");
      }
    } catch (error) {
      console.error(`[ERROR] ${error instanceof Error ? error.message : String(error)}`);
      if (ONCE) process.exitCode = 1;
    }
    if (!ONCE) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  } while (!ONCE);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
