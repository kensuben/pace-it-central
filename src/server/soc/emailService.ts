import nodemailer from "nodemailer";

import { escapeHtml } from "@/lib/security";

import { asText, loadIntegration } from "./wazuhClient";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
  to: string;
  allowSelfSigned: boolean;
}

export interface AlertNotification {
  ruleId: string;
  ruleDescription: string;
  level: number;
  agentName?: string;
  agentIp?: string;
  srcIp?: string;
  timestamp?: string;
  eventClass?: string;
  remediationKey?: string;
  cveCount?: number;
  kevListed?: boolean;
}

export async function getSmtpSettings(): Promise<SmtpSettings | null> {
  const settings = await loadIntegration("smtp");
  if (!settings) return null;
  const { config, secrets } = settings;
  const host = asText(config.host);
  const user = asText(config.user);
  const from = asText(config.from) ?? user;
  const to = Array.isArray(config.to) ? config.to.join(",") : asText(config.to);
  if (!host || !from || !to) return null;
  return {
    host,
    port: Number(config.port) || 587,
    secure: config.secure === true,
    user,
    password: secrets.password,
    from,
    to,
    allowSelfSigned: config.allowSelfSigned === true,
  };
}

export function buildAlertEmail(alert: AlertNotification): { subject: string; html: string; text: string } {
  const rows: [string, unknown][] = [
    ["Rule", `${alert.ruleId} (level ${alert.level})`],
    ["Description", alert.ruleDescription],
    ["Agent", alert.agentName],
    ["Agent IP", alert.agentIp],
    ["Source IP", alert.srcIp],
    ["Grouped CVEs", alert.cveCount && alert.cveCount > 1 ? String(alert.cveCount) : undefined],
    ["CISA KEV", alert.kevListed ? "YES (Actively Exploited)" : undefined],
    ["Time", alert.timestamp],
  ];
  const present = rows.filter(([, value]) => value);
  return {
    subject: `[SOC] Level ${alert.level}: ${alert.ruleDescription}`.replace(/[\r\n]+/g, " ").slice(0, 200),
    html: `<h2>SOC alert</h2><table>${present
      .map(([label, value]) => `<tr><th align="left">${label}</th><td>${escapeHtml(value)}</td></tr>`)
      .join("")}</table>`,
    text: present.map(([label, value]) => `${label}: ${String(value)}`).join("\n"),
  };
}

export async function sendEmail(settings: SmtpSettings, message: { subject: string; html: string; text: string }) {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.user && settings.password ? { user: settings.user, pass: settings.password } : undefined,
    tls: { rejectUnauthorized: !settings.allowSelfSigned },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  try {
    await transport.sendMail({ from: settings.from, to: settings.to, ...message });
  } finally {
    transport.close();
  }
}
