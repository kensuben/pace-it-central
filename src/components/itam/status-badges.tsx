import { cn } from "@/lib/utils";

import { expiryState, humanize } from "./format";
import type { AssetStatus, ItamSource, TicketPriority, TicketSource, TicketStatus } from "./types";

const tones = {
  green: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
  blue: "border-sky-400/40 bg-sky-400/10 text-sky-300",
  amber: "border-amber-400/40 bg-amber-400/10 text-amber-300",
  orange: "border-orange-400/40 bg-orange-400/10 text-orange-300",
  red: "border-red-400/40 bg-red-400/10 text-red-300",
  violet: "border-violet-400/40 bg-violet-400/10 text-violet-300",
  gray: "border-border bg-muted/50 text-muted-foreground",
};
export type Tone = keyof typeof tones;

export function Badge({ tone = "gray", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap", tones[tone])}>{children}</span>;
}

const assetTones: Record<AssetStatus, Tone> = { IN_USE: "green", IN_STOCK: "blue", MAINTENANCE: "amber", RETIRED: "gray", DISPOSED: "gray", LOST: "red" };
const sourceTones: Record<ItamSource | TicketSource, Tone> = { NATIVE: "gray", MANUAL: "gray", GLPI: "blue", JIRA: "violet", SOC_AI: "green" };
const statusTones: Record<TicketStatus, Tone> = { OPEN: "blue", IN_PROGRESS: "violet", WAITING: "amber", RESOLVED: "green", CLOSED: "gray" };
const priorityTones: Record<TicketPriority, Tone> = { LOW: "gray", MEDIUM: "blue", HIGH: "orange", CRITICAL: "red" };

export const AssetStatusBadge = ({ status }: { status: AssetStatus }) => <Badge tone={assetTones[status]}>{humanize(status)}</Badge>;
export const SourceBadge = ({ source }: { source: ItamSource | TicketSource }) => <Badge tone={sourceTones[source]}>{humanize(source)}</Badge>;
export const TicketStatusBadge = ({ status }: { status: TicketStatus }) => <Badge tone={statusTones[status]}>{humanize(status)}</Badge>;
export const TicketPriorityBadge = ({ priority }: { priority: TicketPriority }) => <Badge tone={priorityTones[priority]}>{humanize(priority)}</Badge>;

export function ExpiryBadge({ date }: { date: string | null }) {
  const state = expiryState(date);
  if (state === "none") return <Badge>No date</Badge>;
  if (state === "expired") return <Badge tone="red">Expired</Badge>;
  return state === "expiring" ? <Badge tone="amber">Expiring soon</Badge> : <Badge tone="green">Active</Badge>;
}

export function WazuhBadge({ link }: { link: { wazuhAgentId: string; agentStatus: string | null } | null | undefined }) {
  if (!link) return <Badge>No Wazuh agent</Badge>;
  const status = link.agentStatus?.toLowerCase();
  const tone: Tone = status === "active" ? "green" : status ? "red" : "gray";
  return <Badge tone={tone}>Wazuh {link.wazuhAgentId} · {status?.replaceAll("_", " ") ?? "status unknown"}</Badge>;
}
