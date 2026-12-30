import { BlockList, isIP } from "node:net";

import { isValidAgentId } from "@/lib/security";

import { loadIntegration, wazuhFetch } from "./wazuhClient";

export interface ActiveResponseExecutionResult {
  status: "EXECUTED" | "QUEUED_MANUAL" | "BLOCKED_ALLOWLIST" | "FAILED";
  executed: boolean;
  message: string;
}

const DEFAULT_PROTECTED = ["127.0.0.0/8", "::1", "192.168.250.20", "192.168.1.1", "192.168.250.1", "10.0.0.1"];

/** "::ffff:192.0.2.1" is the same host as "192.0.2.1". */
function normalizeIp(value: string): string {
  const ip = value.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (mapped) return mapped;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (!hex) return ip;
  const [hi, lo] = [Number.parseInt(hex[1]!, 16), Number.parseInt(hex[2]!, 16)];
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

/** An address or CIDR range, e.g. "192.168.250.0/24" or "2001:db8::/32". */
export function isIpOrCidr(value: string): boolean {
  const [address = "", prefix, ...rest] = value.trim().split("/");
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (family === 6 ? 128 : 32);
}

/**
 * Protects loopback, the management server, common `.1` gateways and admin entries.
 * Anything that is not a valid IP, or an allowlist that cannot be read, counts as protected.
 */
export function isProtectedTarget(target: string, allowlist: readonly string[] = []): boolean {
  const ip = normalizeIp(target);
  const family = isIP(ip);
  if (family === 0) return true;
  if (/^(10|192\.168)\.\d{1,3}\.\d{1,3}\.1$/.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.1$/.test(ip)) return true;
  const list = new BlockList();
  for (const entry of [...DEFAULT_PROTECTED, ...allowlist]) {
    if (!isIpOrCidr(entry)) return true;
    const [address, prefix] = entry.trim().split("/") as [string, string | undefined];
    const type = isIP(address) === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) list.addAddress(normalizeIp(address), isIP(normalizeIp(address)) === 6 ? "ipv6" : "ipv4");
    else list.addSubnet(address, Number(prefix), type);
  }
  return list.check(ip, family === 6 ? "ipv6" : "ipv4");
}

export interface ApprovedActionInput {
  actionType: string;
  targetLabel: string;
  payloadJson: unknown;
}

export interface ExecuteActionOptions {
  mode?: "dry_run" | "live";
  allowlist?: string[];
  fetchFn?: typeof wazuhFetch;
}

async function loadActiveResponseSettings(): Promise<{
  mode: "dry_run" | "live";
  allowlist: string[];
}> {
  const settings = await loadIntegration("thresholds");
  const config = settings?.config ?? {};
  const mode = config.activeResponseMode === "live" ? "live" : "dry_run";
  const allowlist = Array.isArray(config.activeResponseAllowlist)
    ? config.activeResponseAllowlist.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  return { mode, allowlist };
}

export async function executeApprovedAction(
  approval: ApprovedActionInput,
  options: ExecuteActionOptions = {},
): Promise<ActiveResponseExecutionResult> {
  if (approval.actionType !== "RESTART_AGENT" && approval.actionType !== "BLOCK_IP") {
    return {
      status: "QUEUED_MANUAL",
      executed: false,
      message:
        "Approved and recorded. No automated executor is connected for this action type; perform it manually.",
    };
  }

  const loaded =
    options.mode !== undefined ? { mode: options.mode, allowlist: options.allowlist ?? [] } : await loadActiveResponseSettings();
  const mode = loaded.mode;
  const allowlist = options.allowlist ?? loaded.allowlist;

  if (mode !== "live") {
    return {
      status: "QUEUED_MANUAL",
      executed: false,
      message:
        "Approved and recorded (Active Response is in dry-run mode). Switch Admin → Settings → Thresholds to Live to dispatch to Wazuh.",
    };
  }

  const fetchImpl = options.fetchFn ?? wazuhFetch;
  const payload = (approval.payloadJson && typeof approval.payloadJson === "object"
    ? approval.payloadJson
    : {}) as { agentId?: string | null; srcIp?: string | null };
  const agentId = typeof payload.agentId === "string" ? payload.agentId.trim() : "";

  if (!agentId || !isValidAgentId(agentId)) {
    return {
      status: "QUEUED_MANUAL",
      executed: false,
      message: "Approved, but missing valid Wazuh agentId for automated dispatch; execute manually.",
    };
  }

  if (approval.actionType === "RESTART_AGENT") {
    try {
      await fetchImpl(`/agents/${encodeURIComponent(agentId)}/restart`, { method: "PUT" });
      return {
        status: "EXECUTED",
        executed: true,
        message: `Restart command dispatched to Wazuh agent #${agentId}.`,
      };
    } catch (error) {
      return {
        status: "FAILED",
        executed: false,
        message: `Failed to dispatch agent restart to Wazuh: ${error instanceof Error ? error.message : "unknown error"}.`,
      };
    }
  }

  // BLOCK_IP via Wazuh Active Response `firewall-drop`
  const targetIp = (payload.srcIp || approval.targetLabel || "").trim();
  if (isIP(targetIp) === 0) {
    return {
      status: "QUEUED_MANUAL",
      executed: false,
      message: `Target "${targetIp}" is not a valid IP address; perform containment manually.`,
    };
  }
  if (isProtectedTarget(targetIp, allowlist)) {
    return {
      status: "BLOCKED_ALLOWLIST",
      executed: false,
      message: `Blocked by safety allowlist: ${targetIp} is a protected infrastructure address.`,
    };
  }

  // Wazuh 5.0 removed PUT /active-response: responses now start from an Active Response monitor in the Indexer.
  return {
    status: "QUEUED_MANUAL",
    executed: false,
    message: `Approved, not executed: Wazuh 5.0 has no API to block ${targetIp}. Block it on the firewall and record the change.`,
  };
}
