import { isSafePublicUrl } from "@/lib/security";

import { buildAlertEmail, getSmtpSettings, sendEmail, type AlertNotification } from "./emailService";
import { asText, loadIntegration } from "./wazuhClient";

const COOLDOWN_MS = 5 * 60_000;
const COOLDOWN_MAX = 1000;
const cooldowns = new Map<string, number>();

export type Channel = "email" | "webhook";
export interface ChannelResult {
  channel: Channel;
  status: "sent" | "cooldown" | "disabled" | "not_configured" | "blocked" | "failed";
}

export function resetNotifierCooldowns(): void {
  cooldowns.clear();
}

/** Reserves the slot; false while the same channel/rule/target is cooling down. */
function reserve(key: string): boolean {
  const now = Date.now();
  if ((cooldowns.get(key) ?? 0) > now) return false;
  cooldowns.delete(key);
  if (cooldowns.size >= COOLDOWN_MAX) cooldowns.delete(cooldowns.keys().next().value as string);
  cooldowns.set(key, now + COOLDOWN_MS);
  return true;
}

function whitelist(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/);
  return list.map((entry) => String(entry).trim()).filter(Boolean);
}

async function postWebhook(url: string, alert: AlertNotification): Promise<void> {
  const text = `[SOC] Level ${alert.level} rule ${alert.ruleId}: ${alert.ruleDescription} (agent ${alert.agentName ?? "n/a"}, source ${alert.srcIp ?? "n/a"})`;
  // Slack treats <...> as links and mentions.
  const slackSafe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: slackSafe, alert }),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Webhook returned HTTP ${response.status}.`);
}

/** Destinations come only from stored configuration, never from the caller. */
export async function notifyAlert(
  alert: AlertNotification,
): Promise<{ suppressed: boolean; results: ChannelResult[] }> {
  const settings = await loadIntegration("notifications");
  const config = settings?.config ?? {};
  const ignored = whitelist(config.ipWhitelist);
  if ([alert.srcIp, alert.agentIp].some((ip) => ip && ignored.includes(ip))) return { suppressed: true, results: [] };

  const target = alert.agentName || alert.agentIp || alert.srcIp || "unknown";
  const deliver = async (channel: Channel, send: () => Promise<void>): Promise<ChannelResult> => {
    const key = `${channel}:${alert.ruleId}:${target}`;
    if (!reserve(key)) return { channel, status: "cooldown" };
    try {
      await send();
      return { channel, status: "sent" };
    } catch (error) {
      cooldowns.delete(key);
      console.error(`SOC ${channel} notification failed:`, error instanceof Error ? error.name : "unknown");
      return { channel, status: "failed" };
    }
  };

  const email = async (): Promise<ChannelResult> => {
    if (config.emailEnabled !== true) return { channel: "email", status: "disabled" };
    const smtp = await getSmtpSettings();
    if (!smtp) return { channel: "email", status: "not_configured" };
    return deliver("email", () => sendEmail(smtp, buildAlertEmail(alert)));
  };
  const webhook = async (): Promise<ChannelResult> => {
    if (config.slackEnabled !== true && config.webhookEnabled !== true)
      return { channel: "webhook", status: "disabled" };
    const url = asText(settings?.secrets.webhookUrl) ?? asText(config.webhookUrl);
    if (!url) return { channel: "webhook", status: "not_configured" };
    if (!isSafePublicUrl(url)) return { channel: "webhook", status: "blocked" };
    return deliver("webhook", () => postWebhook(url, alert));
  };
  return { suppressed: false, results: await Promise.all([email(), webhook()]) };
}
