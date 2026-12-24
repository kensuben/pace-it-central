// Pure helpers for the ITAM/ITSM UI. No React, no server imports.

export type Role = "ADMIN" | "SOC_ANALYST" | "IT_ENGINEER" | "VIEWER";

/** Mirrors the server policy; the API remains the authority. */
export const canEditItam = (role: Role | undefined) => role === "ADMIN" || role === "IT_ENGINEER";
export const canEditTickets = (role: Role | undefined) => canEditItam(role) || role === "SOC_ANALYST";

export const ASSET_STATUSES = ["IN_USE", "IN_STOCK", "MAINTENANCE", "RETIRED", "DISPOSED", "LOST"] as const;
export const ITAM_SOURCES = ["NATIVE", "GLPI", "JIRA"] as const;
export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED", "CLOSED"] as const;
export const TICKET_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export const TICKET_SOURCES = ["MANUAL", "SOC_AI", "GLPI", "JIRA"] as const;
export const ORG_KINDS = ["ORGANIZATION", "LOCATION", "DEPARTMENT"] as const;
export const CONTRACT_KINDS = ["WARRANTY", "SUPPORT", "MAINTENANCE", "LEASE", "OTHER"] as const;
export const ASSET_CATEGORIES = ["Laptop", "Desktop", "Server", "Network", "Storage", "Printer", "Mobile", "Peripheral", "Other"];

/** "IN_USE" -> "In use" */
export function humanize(value: string): string {
  if (value === "SOC_AI") return "SOC AI";
  if (value === "GLPI" || value === "JIRA" || value === "NATIVE") return value;
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DAY_MS = 86_400_000;
const utcDay = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/** Whole calendar days (UTC) until a date; negative once it has passed. */
export function daysUntil(value: string | null | undefined, now: Date = new Date()): number | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.round((utcDay(date) - utcDay(now)) / DAY_MS);
}

export type ExpiryState = "none" | "expired" | "expiring" | "active";

export function expiryState(value: string | null | undefined, now: Date = new Date()): ExpiryState {
  const days = daysUntil(value, now);
  if (days === null) return "none";
  if (days < 0) return "expired";
  return days <= 60 ? "expiring" : "active";
}

export function countdownLabel(value: string | null | undefined, now: Date = new Date()): string {
  const days = daysUntil(value, now);
  if (days === null) return "No expiry date recorded";
  if (days === 0) return "Expires today";
  const unit = Math.abs(days) === 1 ? "day" : "days";
  return days > 0 ? `${days} ${unit} remaining` : `Expired ${-days} ${unit} ago`;
}

/** Date-only values are stored as UTC midnight, so format them in UTC. */
export const formatDate = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString("en-GB", { timeZone: "UTC" }) : "—";
export const formatDateTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString("en-GB") : "—";
export const formatVnd = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : `${value.toLocaleString("vi-VN")} ₫`;
export const toDateInput = (value: string | null | undefined) => value?.slice(0, 10) ?? "";

/** Query string without blank or false values; empty string when nothing is set. */
export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === "" || value === false || value === null || value === undefined) continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** Form values to an API body: blank strings become null, `numeric` fields become numbers. */
export function toPayload(
  values: Record<string, string>,
  { numeric = [], omitBlank = [] }: { numeric?: readonly string[]; omitBlank?: readonly string[] } = {},
): Record<string, string | number | null> {
  const body: Record<string, string | number | null> = {};
  for (const [key, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (!value && omitBlank.includes(key)) continue;
    body[key] = !value ? null : numeric.includes(key) ? Number(value) : value;
  }
  return body;
}

export function seatUsagePercent(used: number, total: number): number {
  if (total <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((used / total) * 100)));
}

/** Only http(s) links are rendered as anchors. */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Depth-first flattening of the organization tree for indented tables and selectors. */
export function flattenTree<T extends { children: T[] }>(nodes: readonly T[], depth = 0): { node: T; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flattenTree(node.children, depth + 1)]);
}
