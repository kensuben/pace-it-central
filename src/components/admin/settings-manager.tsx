"use client";

import { useEffect, useState } from "react";

import { apiRequest, useResource } from "@/components/itam/api";
import { Badge } from "@/components/itam/status-badges";
import { ErrorNotice, Field, inputClass, PageHeader, Select, Skeleton, Tabs, textareaClass } from "@/components/itam/ui";
import { formatDuration } from "@/components/soc/soc-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AiGroupStats, AiStatsResult } from "@/server/ai/aiStats";

const TABS = [
  { id: "wazuh", label: "Wazuh SIEM" },
  { id: "llm", label: "Multi-LLM AI" },
  { id: "alerts", label: "Email & Alerts" },
  { id: "thresholds", label: "Thresholds" },
  { id: "sso", label: "SSO (OIDC)" },
] as const;

type Section = Record<string, unknown> & { saved: boolean; secretsUnreadable: boolean };
interface Settings {
  wazuh: Section;
  llm: Section;
  smtp: Section;
  notifications: Section;
  thresholds: Section;
  sso: Section;
  environment: {
    wazuhApi: boolean;
    wazuhIndexer: boolean;
    llm: boolean;
    metricsIngestTokenDedicated?: boolean;
  };
}
type Key = Exclude<keyof Settings, "environment">;
type Values = Record<string, string | boolean>;

export function SettingsManager() {
  const settings = useResource<Settings>("/api/admin/settings");
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("wazuh");
  const data = settings.data;
  const wazuhReady = Boolean(
    data && (data.wazuh.saved || data.environment.wazuhApi || data.environment.wazuhIndexer),
  );
  const llmReady = Boolean(
    data && (data.llm.enabled === true || (!data.llm.saved && data.environment.llm)),
  );
  const notificationsReady = Boolean(
    data && (data.notifications.emailEnabled === true || data.notifications.slackEnabled === true),
  );
  const dedicatedToken = Boolean(data?.environment.metricsIngestTokenDedicated);

  return (
    <div className="space-y-6">
      <PageHeader description="Integration settings. Secrets are encrypted at rest and never shown again." title="Settings" />
      {data && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white/[0.02] px-4 py-3 text-xs">
          <span className="mr-1 font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Production Readiness:
          </span>
          <Badge tone={wazuhReady ? "green" : "amber"}>
            Wazuh SIEM: {wazuhReady ? "Configured" : "Not set"}
          </Badge>
          <Badge tone={llmReady ? "green" : "amber"}>
            AI Triage (LLM): {llmReady ? "Enabled" : "Disabled"}
          </Badge>
          <Badge tone={notificationsReady ? "green" : "amber"}>
            Notifications: {notificationsReady ? "Enabled" : "Disabled"}
          </Badge>
          <Badge tone={dedicatedToken ? "green" : "amber"}>
            Metrics Token: {dedicatedToken ? "Dedicated env" : "Derived (HMAC)"}
          </Badge>
        </div>
      )}
      <Tabs active={tab} onChange={setTab} tabs={TABS} />
      {settings.error ? <ErrorNotice error={settings.error} onRetry={settings.reload} />
        : !data ? <Skeleton />
        : (
          // Forms stay mounted so unsaved input survives switching tabs.
          <>
            <div hidden={tab !== "wazuh"}><WazuhForm data={data} reload={settings.reload} /></div>
            <div hidden={tab !== "llm"}><LlmForm data={data} reload={settings.reload} /></div>
            <div className="space-y-4" hidden={tab !== "alerts"}>
              <SmtpForm data={data} reload={settings.reload} />
              <NotificationsForm data={data} reload={settings.reload} />
            </div>
            <div hidden={tab !== "thresholds"}><ThresholdsForm data={data} reload={settings.reload} /></div>
            <div hidden={tab !== "sso"}><SsoForm data={data} reload={settings.reload} /></div>
          </>
        )}
    </div>
  );
}

interface FormProps { data: Settings; reload: () => void }

/** Form state seeded from the stored non-secret values; secret inputs start blank. */
function useSection(section: Section, fields: readonly string[], secrets: readonly string[]) {
  const [values, setValues] = useState<Values>(() => {
    const initial: Values = {};
    for (const field of fields) {
      const value = section[field];
      initial[field] = typeof value === "boolean" ? value : Array.isArray(value) ? value.join("\n") : String(value ?? "");
    }
    for (const field of secrets) initial[field] = "";
    return initial;
  });
  const set = (name: string, value: string | boolean) => setValues((current) => ({ ...current, [name]: value }));
  const text = (name: string) => ({
    name,
    className: inputClass,
    value: String(values[name] ?? ""),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(name, event.target.value),
  });
  return { values, set, text };
}
type Form = ReturnType<typeof useSection>;

function SectionForm({ title, section, form, name, body, secrets = [], reload, note, children }: {
  title: string;
  section: Section;
  form: Form;
  name: Key;
  body: () => Record<string, unknown>;
  secrets?: readonly string[];
  reload: () => void;
  note?: string;
  children: React.ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ error?: string }>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setResult(undefined);
    try {
      await apiRequest("/api/admin/settings", { method: "PUT", body: { [name]: body() } });
      for (const secret of secrets) {
        form.set(secret, "");
        form.set(`clear:${secret}`, false);
      }
      setResult({});
      reload();
    } catch (cause) {
      setResult({ error: cause instanceof Error ? cause.message : "Could not save." });
    }
    setSaving(false);
  }

  return (
    <Card>
      <CardContent>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <h2 className="text-lg font-bold">{title}</h2>
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
          {section.secretsUnreadable && <ErrorNotice error="Stored secrets cannot be decrypted (was the encryption key changed?). Re-enter or clear them." />}
          <div className="grid gap-4 sm:grid-cols-2">{children}</div>
          {result?.error && <ErrorNotice error={result.error} />}
          <div className="flex items-center justify-end gap-3">
            {result && !result.error && <span className="text-sm text-emerald-300" role="status">Saved</span>}
            <Button disabled={saving} type="submit">{saving ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function SecretField({ label, name, section, form }: { label: string; name: string; section: Section; form: Form }) {
  const configured = section[`${name}Configured`] === true;
  const clearing = form.values[`clear:${name}`] === true;
  return (
    <div className="grid content-start gap-1.5">
      <Field label={label}>
        <input {...form.text(name)} autoComplete="new-password" disabled={clearing} maxLength={2000} type="password" />
      </Field>
      {(configured || section.secretsUnreadable) && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {configured && <Badge tone="green">Configured — leave blank to keep</Badge>}
          <Check form={form} label="Clear stored value" name={`clear:${name}`} />
        </div>
      )}
    </div>
  );
}

function Check({ form, name, label }: { form: Form; name: string; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input checked={form.values[name] === true} onChange={(event) => form.set(name, event.target.checked)} type="checkbox" />
      {label}
    </label>
  );
}

/** Maps form state to the API body: `clear:x` becomes `clearX`. */
function toBody(values: Values): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) =>
      key.startsWith("clear:") ? [`clear${key.charAt(6).toUpperCase()}${key.slice(7)}`, value] : [key, value],
    ),
  );
}

function WazuhForm({ data, reload }: FormProps) {
  const section = data.wazuh;
  const form = useSection(section, ["managerUrl", "apiUser", "indexerUrl", "indexerUser"], ["apiPassword", "indexerPassword"]);
  const env = data.environment.wazuhApi || data.environment.wazuhIndexer;
  return (
    <SectionForm body={() => toBody(form.values)} form={form} name="wazuh" note={env ? "Wazuh variables are also set in the server environment. They apply wherever the values here are incomplete." : "Leave everything blank if you do not use Wazuh."} reload={reload} secrets={["apiPassword", "indexerPassword"]} section={section} title="Wazuh SIEM">
      <Field label="Manager API URL"><input {...form.text("managerUrl")} placeholder="https://wazuh.example.com:55000" type="url" /></Field>
      <Field label="Indexer URL"><input {...form.text("indexerUrl")} placeholder="https://wazuh.example.com:9200" type="url" /></Field>
      <Field label="API user"><input {...form.text("apiUser")} autoComplete="off" /></Field>
      <Field label="Indexer user"><input {...form.text("indexerUser")} autoComplete="off" /></Field>
      <SecretField form={form} label="API password" name="apiPassword" section={section} />
      <SecretField form={form} label="Indexer password" name="indexerPassword" section={section} />
    </SectionForm>
  );
}

function LlmForm({ data, reload }: FormProps) {
  const section = data.llm;
  const form = useSection(section, ["enabled", "provider", "model", "knowledgeModel", "baseUrl"], ["apiKey"]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const note = !section.saved && data.environment.llm
    ? "An AI provider is currently supplied by environment variables. Saving here overrides it, even when disabled."
    : "Changing the provider or base URL discards the stored API key.";

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = (
        await apiRequest<{
          ok: boolean;
          provider: string;
          model: string;
          latencyMs: number;
          enabled?: boolean;
        }>("/api/soc/ai/test", { method: "POST" })
      ).data;
      if (result.ok) {
        const suffix = result.enabled === false ? " — AI triage is currently OFF" : "";
        setTestResult({
          ok: true,
          text: `Connected: ${result.provider} / ${result.model} (${result.latencyMs} ms)${suffix}`,
        });
      } else {
        setTestResult({
          ok: false,
          text: `Connected to ${result.provider} / ${result.model}, but health-check returned ok=false.`,
        });
      }
    } catch (cause) {
      setTestResult({
        ok: false,
        text: cause instanceof Error ? cause.message : "Could not reach the configured LLM provider.",
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionForm body={() => toBody(form.values)} form={form} name="llm" note={note} reload={reload} secrets={["apiKey"]} section={section} title="Multi-LLM AI triage">
        <div className="sm:col-span-2"><Check form={form} label="Enable AI triage" name="enabled" /></div>
        <Field label="Provider"><Select {...form.text("provider")} options={[{ value: "ANTHROPIC", label: "Anthropic" }, { value: "GEMINI", label: "Google Gemini" }, { value: "OPENAI_COMPAT", label: "OpenAI-compatible / AnythingLLM / Ollama" }]} /></Field>
        <Field label="Model (blank for the default)"><input {...form.text("model")} maxLength={128} /></Field>
        {form.values.provider === "OPENAI_COMPAT" && (
          <Field label="Knowledge workspace (AnythingLLM slug, for fix suggestions)"><input {...form.text("knowledgeModel")} maxLength={128} placeholder="soc-knowledge" /></Field>
        )}
        <Field label="Base URL (OpenAI-compatible only)" wide><input {...form.text("baseUrl")} placeholder="http://<host>:3001/api/v1/openai" type="url" /></Field>
        {form.values.provider === "OPENAI_COMPAT" && (
          <div className="space-y-1 text-sm text-muted-foreground sm:col-span-2">
            <p>
              <strong>AnythingLLM v1.21+:</strong> Base URL <code>http://&lt;host&gt;:3001/api/v1/openai</code>, Model = workspace slug (e.g. <code>soc-triage</code>), API key = scoped key restricted to <code>OpenAI compatible</code> + <code>soc-triage</code> only.
            </p>
            <p>
              <strong>Ollama:</strong> Base URL <code>http://host.docker.internal:11434/v1</code>, Model = e.g. <code>qwen2.5:14b</code> (no API key needed).
            </p>
          </div>
        )}
        <SecretField form={form} label="API key" name="apiKey" section={section} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button disabled={testing} onClick={() => void testConnection()} size="sm" type="button" variant="outline">
            {testing ? "Testing…" : "Test LLM connection"}
          </Button>
          {testResult && (
            <span className={testResult.ok ? "text-xs text-emerald-300" : "text-xs text-rose-300"} role="status">
              {testResult.text}
            </span>
          )}
        </div>
      </SectionForm>
      <AiResponseStatsCard />
    </div>
  );
}

function AiResponseStatsCard() {
  const [stats, setStats] = useState<AiStatsResult | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AiStatsResult>("/api/soc/ai/stats?days=7")
      .then((res) => {
        if (cancelled) return;
        setStats(res.data);
        setTruncated(res.meta?.truncated === true);
      })
      .catch((cause) => {
        if (cancelled) return;
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load AI response times.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows: { label: string; data: AiGroupStats }[] = stats
    ? [
        { label: "Analysis", data: stats.analysis },
        { label: "Remediation", data: stats.remediation },
      ]
    : [];

  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">AI response times (last 7 days)</h3>
          {truncated && (
            <span className="text-xs text-muted-foreground">
              Showing the 1,000 most recent records.
            </span>
          )}
        </div>
        {error ? (
          <p className="text-xs text-rose-300" role="alert">
            {error}
          </p>
        ) : !stats ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Endpoint</th>
                  <th className="py-2 pr-4 font-medium">Calls</th>
                  <th className="py-2 pr-4 font-medium">Failed</th>
                  <th className="py-2 pr-4 font-medium">Failure rate</th>
                  <th className="py-2 pr-4 font-medium">p50</th>
                  <th className="py-2 pr-4 font-medium">p95</th>
                  <th className="py-2 font-medium">Max</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ label, data }) => (
                  <tr className="border-b last:border-0" key={label}>
                    <td className="py-2 pr-4 font-medium">{label}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {data.count}
                      {data.count < 20 && (
                        <span className="ml-2 text-muted-foreground">
                          Small sample
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{data.failed}</td>
                    <td className="py-2 pr-4 tabular-nums">
                      {data.failureRate === null
                        ? "—"
                        : `${(data.failureRate * 100).toFixed(1)}%`}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {data.p50Ms === null ? "—" : formatDuration(data.p50Ms)}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">
                      {data.p95Ms === null ? "—" : formatDuration(data.p95Ms)}
                    </td>
                    <td className="py-2 tabular-nums">
                      {data.maxMs === null ? "—" : formatDuration(data.maxMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SmtpForm({ data, reload }: FormProps) {
  const section = data.smtp;
  const form = useSection(section, ["host", "port", "secure", "user", "from", "to", "allowSelfSigned"], ["password"]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function sendTestEmail() {
    setTesting(true);
    setTestResult(null);
    try {
      await apiRequest("/api/soc/notifications/test-email", { method: "POST" });
      setTestResult({ ok: true, text: "Test email sent successfully." });
    } catch (cause) {
      setTestResult({ ok: false, text: cause instanceof Error ? cause.message : "Could not send test email." });
    } finally {
      setTesting(false);
    }
  }

  return (
    <SectionForm body={() => ({ ...toBody(form.values), port: Number(form.values.port) })} form={form} name="smtp" reload={reload} secrets={["password"]} section={section} title="Email (SMTP)">
      <Field label="Host"><input {...form.text("host")} placeholder="smtp.example.com" /></Field>
      <Field label="Port"><input {...form.text("port")} max={65535} min={1} required type="number" /></Field>
      <Field label="User"><input {...form.text("user")} autoComplete="off" /></Field>
      <SecretField form={form} label="Password" name="password" section={section} />
      <Field label="From"><input {...form.text("from")} placeholder="soc@example.com" /></Field>
      <Field label="To (comma separated)"><input {...form.text("to")} placeholder="it@example.com" /></Field>
      <Check form={form} label="Implicit TLS (usually port 465)" name="secure" />
      <Check form={form} label="Allow self-signed certificates (disables verification)" name="allowSelfSigned" />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button disabled={testing} onClick={() => void sendTestEmail()} size="sm" type="button" variant="outline">
          {testing ? "Sending…" : "Send test email"}
        </Button>
        {testResult && (
          <span className={testResult.ok ? "text-xs text-emerald-300" : "text-xs text-rose-300"} role="status">
            {testResult.text}
          </span>
        )}
      </div>
    </SectionForm>
  );
}

function NotificationsForm({ data, reload }: FormProps) {
  const section = data.notifications;
  const form = useSection(section, ["emailEnabled", "slackEnabled", "ipWhitelist"], ["webhookUrl"]);
  const body = () => ({
    ...toBody(form.values),
    ipWhitelist: String(form.values.ipWhitelist).split(/[\s,]+/).filter(Boolean),
  });
  return (
    <SectionForm body={body} form={form} name="notifications" reload={reload} secrets={["webhookUrl"]} section={section} title="Alert notifications">
      <Check form={form} label="Send email alerts" name="emailEnabled" />
      <Check form={form} label="Send Slack / webhook alerts" name="slackEnabled" />
      <SecretField form={form} label="Webhook URL (public http/https)" name="webhookUrl" section={section} />
      <Field label="Ignored IP addresses (one per line)">
        <textarea className={textareaClass} onChange={(event) => form.set("ipWhitelist", event.target.value)} value={String(form.values.ipWhitelist)} />
      </Field>
    </SectionForm>
  );
}

function ThresholdsForm({ data, reload }: FormProps) {
  const section = data.thresholds;
  const form = useSection(
    section,
    [
      "cpuWarning",
      "memoryWarning",
      "diskCritical",
      "autoTicketSeverity",
      "investigationV2Mode",
      "activeResponseMode",
      "activeResponseAllowlist",
    ],
    [],
  );
  const body = () => ({
    autoTicketSeverity: form.values.autoTicketSeverity,
    investigationV2Mode: form.values.investigationV2Mode || "enforce",
    activeResponseMode: form.values.activeResponseMode === "live" ? "live" : "dry_run",
    activeResponseAllowlist: String(form.values.activeResponseAllowlist ?? "")
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    cpuWarning: Number(form.values.cpuWarning),
    memoryWarning: Number(form.values.memoryWarning),
    diskCritical: Number(form.values.diskCritical),
  });
  const percent = { max: 100, min: 1, required: true, type: "number" } as const;
  return (
    <SectionForm body={body} form={form} name="thresholds" note={section.saved ? undefined : "These are suggested defaults; nothing has been saved yet."} reload={reload} section={section} title="Thresholds & Response Policy">
      <Field label="CPU warning (%)"><input {...form.text("cpuWarning")} {...percent} /></Field>
      <Field label="Memory warning (%)"><input {...form.text("memoryWarning")} {...percent} /></Field>
      <Field label="Disk critical (%)"><input {...form.text("diskCritical")} {...percent} /></Field>
      <Field label="Create tickets automatically for"><Select {...form.text("autoTicketSeverity")} options={[{ value: "CRITICAL", label: "Critical only" }, { value: "HIGH", label: "High and critical" }, { value: "NONE", label: "Never" }]} /></Field>
      <Field label="SOC Investigation V2"><Select {...form.text("investigationV2Mode")} options={[{ value: "enforce", label: "Enforce (V2 priorities)" }, { value: "shadow", label: "Shadow (record only)" }, { value: "off", label: "Off (legacy)" }]} /></Field>
      <Field label="Active Response Mode"><Select {...form.text("activeResponseMode")} options={[{ value: "dry_run", label: "Dry-run (manual execution only)" }, { value: "live", label: "Live (dispatch approved BLOCK_IP / RESTART_AGENT)" }]} /></Field>
      <Field label="Active Response Allowlist (IPs or CIDR, comma-separated)"><input {...form.text("activeResponseAllowlist")} placeholder="e.g. 192.168.250.10, 192.168.250.0/24" /></Field>
    </SectionForm>
  );
}

function SsoForm({ data, reload }: FormProps) {
  const section = data.sso;
  const form = useSection(
    section,
    ["enabled", "providerName", "issuerUrl", "clientId", "allowedDomains", "autoProvision"],
    ["clientSecret"],
  );
  const body = () => ({
    ...toBody(form.values),
    allowedDomains: String(form.values.allowedDomains)
      .split(/[\s,]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  });
  const callbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/auth/oidc/callback`
      : "https://itcentral.pace.edu.vn/api/auth/oidc/callback";
  return (
    <SectionForm
      body={body}
      form={form}
      name="sso"
      note={`Configure Google Workspace or Microsoft Entra ID with Redirect URI: ${callbackUrl}`}
      reload={reload}
      secrets={["clientSecret"]}
      section={section}
      title="Single Sign-On (OIDC)"
    >
      <Check form={form} label="Enable OIDC SSO login" name="enabled" />
      <Check form={form} label="Auto-provision new users as VIEWER" name="autoProvision" />
      <Field label="Provider label"><input {...form.text("providerName")} placeholder="Google Workspace" /></Field>
      <Field label="Issuer URL (https://)"><input {...form.text("issuerUrl")} placeholder="https://accounts.google.com" /></Field>
      <Field label="Client ID"><input {...form.text("clientId")} autoComplete="off" /></Field>
      <SecretField form={form} label="Client secret" name="clientSecret" section={section} />
      <Field label="Allowed email domains (one per line)">
        <textarea
          className={textareaClass}
          onChange={(event) => form.set("allowedDomains", event.target.value)}
          placeholder="pace.edu.vn"
          value={String(form.values.allowedDomains)}
        />
      </Field>
    </SectionForm>
  );
}
