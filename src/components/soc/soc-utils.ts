// Pure, client-safe helpers for the SOC UI (no React, no server imports).
import { sanitizeCsvCell } from "@/lib/security";

export interface ApiResult<T> {
  data: T;
  meta: Record<string, unknown>;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

interface Envelope<T> {
  data?: T;
  meta?: Record<string, unknown>;
  errors?: { message?: string }[];
}

export async function apiFetch<T>(
  url: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok || body?.data === undefined || body.data === null) {
    const message =
      body?.errors?.[0]?.message ?? `Request failed (HTTP ${response.status}).`;
    throw new ApiRequestError(message, response.status);
  }
  return { data: body.data, meta: body.meta ?? {} };
}

export function sendJson<T>(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown,
) {
  return apiFetch<T>(url, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
}

export function buildQuery(
  params: Record<string, string | number | null | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (
      value !== undefined &&
      value !== null &&
      value !== "" &&
      value !== "all"
    )
      query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows]
    .map((row) => row.map(sanitizeCsvCell).join(","))
    .join("\r\n");
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: unknown[][],
): void {
  const blob = new Blob(["\ufeff", toCsv(headers, rows)], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function formatDateTime(
  value: string | number | Date | null | undefined,
): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export function mitreTechniqueUrl(id: string): string | null {
  return /^T\d{4}(\.\d{3})?$/.test(id)
    ? `https://attack.mitre.org/techniques/${id.replace(".", "/")}/`
    : null;
}

export function mitreTacticUrl(id: string): string | null {
  return /^TA\d{4}$/.test(id)
    ? `https://attack.mitre.org/tactics/${id}/`
    : null;
}

/** Only http(s) links from upstream data are rendered as anchors. */
export function safeExternalUrl(
  value: string | null | undefined,
): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

/** SSE reconnect delay: 2s, 4s, 8s, 16s, then capped at 30s. */
export function backoffDelay(attempt: number): number {
  return Math.min(30_000, 2000 * 2 ** Math.max(0, attempt));
}

export interface CpuSnapshot {
  idleSeconds: number;
  totalSeconds: number;
}

/** Utilisation between two cumulative counter snapshots; null when not yet computable. */
export function cpuPercent(
  previous: CpuSnapshot | null,
  next: CpuSnapshot,
): number | null {
  if (!previous) return null;
  const total = next.totalSeconds - previous.totalSeconds;
  const idle = next.idleSeconds - previous.idleSeconds;
  if (total <= 0 || idle < 0) return null;
  return (
    Math.round(Math.min(100, Math.max(0, (1 - idle / total) * 100)) * 10) / 10
  );
}

export interface TrendPoint {
  date: string;
  critical?: number;
  high?: number;
  medium?: number;
  low?: number;
}

/** Folds the four Wazuh severity bands into the three chart series. */
export function toTrendSeries(points: TrendPoint[]) {
  return points.map((p) => ({
    date: p.date.slice(5, 10),
    critical: (p.critical ?? 0) + (p.high ?? 0),
    warning: p.medium ?? 0,
    info: p.low ?? 0,
  }));
}

/** Named tactics only: Wazuh rules without a tactic must not count as coverage. */
export function coveredTactics(
  tactics: (string | null | undefined)[],
): Set<string> {
  return new Set(tactics.filter((t): t is string => Boolean(t?.trim())));
}

/** Formats milliseconds as `7.7s` below 60s and `1m 05s` from 60s upward (`59960` -> `1m 00s`). */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const roundedTenths = Math.round(ms / 100);
  if (roundedTenths < 600) {
    return `${(roundedTenths / 10).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1000);
  return `${Math.floor(totalSeconds / 60)}m ${String(totalSeconds % 60).padStart(2, "0")}s`;
}
