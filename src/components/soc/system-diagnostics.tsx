"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

import {
  apiFetch,
  ApiRequestError,
  errorMessage,
  formatDateTime,
  sendJson,
} from "./soc-utils";
import { Badge, ErrorBanner, inputClass, Panel } from "./ui";

interface Check {
  available: boolean;
  message?: string;
}
interface Diagnostics {
  manager: Check;
  indexer: Check;
  nodeExporter: Check;
  checkedAt: string;
}

export function SystemDiagnostics() {
  const [ip, setIp] = useState("");
  const [result, setResult] = useState<Diagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const agentIp = ip.trim() || undefined;
    try {
      const { data } = await sendJson<Diagnostics>(
        "/api/soc/system/diagnostics",
        "POST",
        { agentIp },
      );
      setResult(data);
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.status === 403) {
        setNotice(
          "Forcing a fresh check requires an administrator. Showing the standard health check instead.",
        );
        const query = agentIp ? `?agentIp=${encodeURIComponent(agentIp)}` : "";
        await apiFetch<Diagnostics>(`/api/soc/system/diagnostics${query}`)
          .then(({ data }) => setResult(data))
          .catch((fallback: unknown) => setError(errorMessage(fallback)));
      } else {
        setError(errorMessage(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      description="Wazuh Manager, Indexer and Node Exporter reachability"
      title="System diagnostics"
    >
      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <input
          aria-label="Node Exporter IP (optional)"
          className={inputClass}
          onChange={(e) => setIp(e.target.value)}
          placeholder="Private IP (optional)"
          value={ip}
        />
        <Button disabled={busy} size="sm" type="submit">
          {busy ? "Checking…" : "Run diagnostics"}
        </Button>
      </form>
      <ErrorBanner message={error} />
      {notice && <p className="mb-3 text-xs text-amber-300">{notice}</p>}
      {result && (
        <>
          <ul className="space-y-2 text-sm">
            {(
              [
                ["Wazuh Manager", result.manager],
                ["Wazuh Indexer", result.indexer],
                ["Node Exporter", result.nodeExporter],
              ] as const
            ).map(([name, check]) => (
              <li className="flex flex-wrap items-center gap-3" key={name}>
                <Badge
                  className={
                    check.available
                      ? "border-emerald-500/40 text-emerald-300"
                      : "border-rose-500/40 text-rose-300"
                  }
                >
                  {check.available ? "✓ Reachable" : "✕ Unavailable"}
                </Badge>
                <span className="font-semibold">{name}</span>
                {check.message && (
                  <span className="text-muted-foreground">{check.message}</span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Checked {formatDateTime(result.checkedAt)}
          </p>
        </>
      )}
    </Panel>
  );
}
