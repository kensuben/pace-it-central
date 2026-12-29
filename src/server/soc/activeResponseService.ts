import { isIP } from "node:net";

import { isValidAgentId } from "@/lib/security";

import { loadIntegration, wazuhFetch } from "./wazuhClient";

export interface ActiveResponseExecutionResult {
  status: "EXECUTED" | "QUEUED_MANUAL" | "BLOCKED_ALLOWLIST" | "FAILED";
  executed: boolean;
  message: string;
}

const DEFAULT_PROTECTED_IPS = new Set([
  "127.0.0.1",
  "::1",
  "192.168.250.20",
  "192.168.1.1",
  "192.168.250.1",
  "10.0.0.1",
]);

/** Protects loopback, management server, common RFC1918 `.1` gateways, and admin allowlist entries. */
export function isProtectedTarget(target: string, allowlist: readonly string[] = []): boolean {
  const normalized = target.trim().toLowerCase();
  if (!normalized) return true;
  if (DEFAULT_PROTECTED_IPS.has(normalized)) return true;
  if (normalized.startsWith("127.") || normalized === "localhost") return true;
  if (/^(10|192\.168)\.\d{1,3}\.\d{1,3}\.1$/.test(normalized)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.1$/.test(normalized)) return true;
  return allowlist.some((entry) => entry.trim().toLowerCase() === normalized);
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

  try {
    await fetchImpl(`/active-response?agents_list=${encodeURIComponent(agentId)}`, {
      method: "PUT",
      body: {
        command: "firewall-drop",
        arguments: [targetIp],
        alert: { data: { srcip: targetIp } },
      },
    });
    return {
      status: "EXECUTED",
      executed: true,
      message: `Active Response firewall-drop for ${targetIp} dispatched to agent #${agentId}.`,
    };
  } catch (error) {
    return {
      status: "FAILED",
      executed: false,
      message: `Failed to dispatch firewall-drop to Wazuh: ${error instanceof Error ? error.message : "unknown error"}.`,
    };
  }
}
