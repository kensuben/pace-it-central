"use client";

import { useState } from "react";

import { apiRequest, useResource } from "@/components/itam/api";
import { formatDateTime, humanize } from "@/components/itam/format";
import { Badge } from "@/components/itam/status-badges";
import { DataTable, EmptyState, ErrorNotice, Field, inputClass, PageHeader, Select, Skeleton } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const API = "/api/integrations/itam";

type Connector = "GLPI" | "JIRA";
type Values = Record<string, string | number | boolean>;

interface Run {
  id: string;
  connector: string;
  direction: string;
  status: string;
  pulledCount: number;
  pushedCount: number;
  errorCount: number;
  summaryJson: { errors?: string[] } | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface Overview {
  glpi: Values;
  jira: Values;
  runs: Run[];
}

interface SyncResult {
  dryRun: boolean;
  status: string;
  pulledCount: number;
  errorCount: number;
  error: string | null;
  summary: Record<string, number | string[]> & { errors: string[] };
}

interface Outcome {
  ok: boolean;
  text: string;
  lines?: string[];
}

interface Input {
  name: string;
  label: string;
  secret?: boolean;
  placeholder?: string;
  wide?: boolean;
  options?: { value: string; label: string }[];
}

const DIRECTIONS = [
  { value: "PULL", label: "Pull assets" },
  { value: "PUSH", label: "Tickets (push & status)" },
  { value: "BOTH", label: "Both" },
];

const CARDS: Record<Connector, { title: string; description: string; inputs: Input[] }> = {
  GLPI: {
    title: "GLPI Connector",
    description: "GLPI 9.5 / 10 REST API (apirest.php).",
    inputs: [
      { name: "baseUrl", label: "Base URL", placeholder: "https://glpi.example.com", wide: true },
      { name: "appToken", label: "App token", secret: true },
      { name: "userToken", label: "User token", secret: true },
    ],
  },
  JIRA: {
    title: "Jira Service Management / Assets Connector",
    description: "Jira Cloud (email + API token) or Data Center (personal access token).",
    inputs: [
      { name: "deployment", label: "Deployment", options: [{ value: "CLOUD", label: "Cloud" }, { value: "DATA_CENTER", label: "Data Center" }] },
      { name: "baseUrl", label: "Base URL", placeholder: "https://your-site.atlassian.net" },
      { name: "email", label: "Account email (Cloud)" },
      { name: "apiToken", label: "API token / PAT", secret: true },
      { name: "projectKey", label: "Project key" },
      { name: "issueType", label: "Issue type" },
      { name: "workspaceId", label: "Assets workspace ID (Cloud)", placeholder: "Auto-detected when blank" },
      { name: "objectSchemaId", label: "Object schema ID" },
      { name: "objectTypeId", label: "Object type ID (asset writes)" },
      { name: "aqlQuery", label: "AQL query", placeholder: 'objectType IN ("Laptop", "Server")', wide: true },
    ],
  },
};

const failure = (cause: unknown): Outcome => ({ ok: false, text: cause instanceof Error ? cause.message : "The request failed." });

function describeSync(result: SyncResult): Outcome {
  const counts = Object.entries(result.summary)
    .filter(([, value]) => typeof value === "number" && value > 0)
    .map(([key, value]) => `${humanize(key.replace(/([A-Z])/g, "_$1").toUpperCase())}: ${String(value)}`);
  const head = result.dryRun ? "Dry run (nothing was written)" : "Sync";
  return {
    ok: result.status === "SUCCEEDED" && result.errorCount === 0,
    text: `${head} ${result.status.toLowerCase()}: ${result.pulledCount} assets pulled, ${result.errorCount} errors.${result.error ? ` ${result.error}` : ""}`,
    lines: [...counts, ...result.summary.errors],
  };
}

function ConnectorCard({ connector, saved, onChanged }: { connector: Connector; saved: Values; onChanged: () => void }) {
  const card = CARDS[connector];
  // Secret inputs start blank; a blank value keeps what the server has stored.
  const [values, setValues] = useState<Values>({});
  const [busy, setBusy] = useState<string>();
  const [outcome, setOutcome] = useState<Outcome>();
  const value = (name: string) => values[name] ?? saved[name] ?? "";
  const set = (name: string, next: string | number | boolean) => setValues((current) => ({ ...current, [name]: next }));
  const dirty = Object.keys(values).length > 0;

  async function run(action: string, work: () => Promise<Outcome>) {
    setBusy(action);
    setOutcome(undefined);
    try {
      setOutcome(await work());
    } catch (cause) {
      setOutcome(failure(cause));
    } finally {
      setBusy(undefined);
    }
  }

  const save = () =>
    run("save", async () => {
      await apiRequest(API, { method: "PUT", body: { connector, config: values } });
      setValues({});
      onChanged();
      return { ok: true, text: "Configuration saved." };
    });

  const test = () =>
    run("test", async () => {
      const { data } = await apiRequest<{ ok: boolean; message: string }>(`${API}/test`, {
        method: "POST",
        body: { connector, config: values },
      });
      return { ok: data.ok, text: data.message };
    });

  const sync = (dryRun: boolean) =>
    run(dryRun ? "preview" : "sync", async () => {
      try {
        const { data } = await apiRequest<SyncResult>(`${API}/sync`, {
          method: "POST",
          body: { connector, direction: saved.syncDirection, dryRun },
        });
        return describeSync(data);
      } finally {
        if (!dryRun) onChanged();
      }
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{card.title}</CardTitle>
        <CardDescription>{card.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input checked={Boolean(value("isEnabled"))} onChange={(event) => set("isEnabled", event.target.checked)} type="checkbox" />
            Enable scheduled sync
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {card.inputs.map((input) => (
              <Field key={input.name} label={input.label} wide={input.wide}>
                {input.options ? (
                  <Select onChange={(event) => set(input.name, event.target.value)} options={input.options} value={String(value(input.name))} />
                ) : (
                  <input
                    autoComplete={input.secret ? "new-password" : "off"}
                    className={inputClass}
                    onChange={(event) => set(input.name, event.target.value)}
                    placeholder={input.secret && saved[`${input.name}Configured`] ? "Configured — leave blank to keep" : input.placeholder}
                    type={input.secret ? "password" : "text"}
                    value={String(input.secret ? (values[input.name] ?? "") : value(input.name))}
                  />
                )}
              </Field>
            ))}
            <Field label="Sync interval (minutes)">
              <input className={inputClass} max={10080} min={5} onChange={(event) => set("syncIntervalMinutes", Number(event.target.value))} required type="number" value={Number(value("syncIntervalMinutes")) || ""} />
            </Field>
            <Field label="Sync direction">
              <Select onChange={(event) => set("syncDirection", event.target.value)} options={DIRECTIONS} value={String(value("syncDirection"))} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input checked={Boolean(value("autoPushTickets"))} onChange={(event) => set("autoPushTickets", event.target.checked)} type="checkbox" />
            Automatically create open IT Central tickets in {connector === "GLPI" ? "GLPI" : "Jira"}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={Boolean(busy)} type="submit">{busy === "save" ? "Saving…" : "Save Config"}</Button>
            <Button disabled={Boolean(busy)} onClick={() => void test()} type="button" variant="outline">{busy === "test" ? "Testing…" : "Test Connection"}</Button>
            <Button disabled={Boolean(busy) || dirty} onClick={() => void sync(true)} type="button" variant="outline">{busy === "preview" ? "Previewing…" : "Dry-Run Preview"}</Button>
            <Button disabled={Boolean(busy) || dirty} onClick={() => void sync(false)} type="button" variant="outline">{busy === "sync" ? "Syncing…" : "Sync Now"}</Button>
          </div>
          {dirty && <p className="text-xs text-muted-foreground">Save your changes before previewing or syncing.</p>}
          {outcome && (
            <div className={`rounded-xl border p-3 text-sm ${outcome.ok ? "border-emerald-500/50 bg-emerald-500/10" : "border-destructive/50 bg-destructive/10"}`} role="status">
              <p className="break-words">{outcome.text}</p>
              {outcome.lines && outcome.lines.length > 0 && (
                <ul className="mt-2 list-inside list-disc break-words">{outcome.lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ul>
              )}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function duration(run: Run): string {
  if (!run.finishedAt) return "—";
  const seconds = (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.round(seconds / 60)} min`;
}

export function ItamIntegrationsPanel() {
  const overview = useResource<Overview>(API);
  const data = overview.data;
  return (
    <div className="space-y-6">
      <PageHeader description="Connect GLPI or Jira as external sources. IT Central keeps the Digital Twin device links." title="Integrations" />
      {overview.error && <ErrorNotice error={overview.error} onRetry={overview.reload} />}
      {!data ? (!overview.error && <Skeleton />) : (
        <>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <ConnectorCard connector="GLPI" onChanged={overview.reload} saved={data.glpi} />
            <ConnectorCard connector="JIRA" onChanged={overview.reload} saved={data.jira} />
          </div>
          <section className="space-y-3">
            <h2 className="text-lg font-bold">Sync History</h2>
            {data.runs.length === 0 ? (
              <EmptyState description="Runs from Sync Now and the scheduled worker appear here." title="No sync runs yet" />
            ) : (
              <DataTable headers={["Started", "Connector", "Direction", "Status", "Pulled", "Pushed", "Errors", "Duration", "Error message"]}>
                {data.runs.map((run) => (
                  <tr key={run.id}>
                    <td>{formatDateTime(run.startedAt)}</td>
                    <td>{run.connector}</td>
                    <td>{run.direction}</td>
                    <td><Badge tone={run.status === "SUCCEEDED" ? "green" : run.status === "FAILED" ? "red" : "blue"}>{humanize(run.status)}</Badge></td>
                    <td>{run.pulledCount}</td>
                    <td>{run.pushedCount}</td>
                    <td>{run.errorCount}</td>
                    <td>{duration(run)}</td>
                    <td className="max-w-sm break-words">{run.error ?? run.summaryJson?.errors?.[0] ?? "—"}</td>
                  </tr>
                ))}
              </DataTable>
            )}
          </section>
        </>
      )}
    </div>
  );
}
