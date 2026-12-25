"use client";

import { useEffect, useState } from "react";

import type { SocAlert } from "@/server/soc/alertStreamService";

import { AlertDetailModal, fromSocAlert } from "./alert-detail-modal";
import { backoffDelay, formatDateTime } from "./soc-utils";
import { EmptyState, Panel, SeverityBadge, Unavailable } from "./ui";

const MAX_ROWS = 50;

export function LiveAttackFeed() {
  const [alerts, setAlerts] = useState<SocAlert[]>([]);
  const [connected, setConnected] = useState(false);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [selected, setSelected] = useState<SocAlert | null>(null);

  useEffect(() => {
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      source?.close();
      if (disposed) return;
      source = new EventSource("/api/soc/alerts/stream");
      source.onopen = () => {
        attempt = 0;
        setConnected(true);
      };
      source.addEventListener("alerts", (event) => {
        const { alerts: fresh } = JSON.parse(
          (event as MessageEvent<string>).data,
        ) as { alerts: SocAlert[] };
        setUnavailable(null);
        setAlerts((previous) => {
          const seen = new Set(fresh.map((a) => a.id));
          return [...fresh, ...previous.filter((a) => !seen.has(a.id))]
            .sort((a, b) =>
              (b.timestamp ?? "").localeCompare(a.timestamp ?? ""),
            )
            .slice(0, MAX_ROWS);
        });
      });
      source.addEventListener("status", (event) => {
        const status = JSON.parse((event as MessageEvent<string>).data) as {
          message?: string;
        };
        setUnavailable(status.message ?? "Alert polling failed.");
      });
      source.onerror = () => {
        // Take over from the browser's own retry so reconnects back off.
        source?.close();
        setConnected(false);
        clearTimeout(timer);
        timer = setTimeout(connect, backoffDelay(attempt++));
      };
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      source?.close();
    };
  }, []);

  return (
    <Panel
      actions={
        <span
          className="flex items-center gap-2 text-xs text-muted-foreground"
          role="status"
        >
          <span
            className={`size-2 rounded-full ${connected ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          {connected ? "Live" : "Reconnecting…"}
        </span>
      }
      title="Live Attack Feed"
    >
      {unavailable && <Unavailable message={unavailable} />}
      {alerts.length === 0 ? (
        <EmptyState
          hint="New alerts from the last 24 hours appear here as they arrive."
          title="No alerts received"
        />
      ) : (
        <ul className="max-h-96 divide-y overflow-y-auto">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <button
                className="flex w-full items-start gap-3 py-2.5 text-left hover:bg-white/5"
                onClick={() => setSelected(alert)}
                type="button"
              >
                <SeverityBadge severity={alert.severity} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {alert.rule.description}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {alert.agent.name}
                    {alert.srcIp ? ` · from ${alert.srcIp}` : ""} ·{" "}
                    {formatDateTime(alert.timestamp)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <AlertDetailModal
          alert={fromSocAlert(selected)}
          onClose={() => setSelected(null)}
        />
      )}
    </Panel>
  );
}
