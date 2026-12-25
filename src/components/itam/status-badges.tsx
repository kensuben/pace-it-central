import { cn } from "@/lib/utils";

import { expiryState, humanize } from "./format";
import type { AssetStatus, ItamSource, TicketPriority, TicketSource, TicketStatus } from "./types";

const tones = {
  green: "border-emerald-400/30 bg-emerald-500/12 text-emerald-300",
  blue: "border-[#2885f1]/35 bg-[#2885f1]/14 text-[#7cc2ff]",
  amber: "border-[#fecd42]/35 bg-[#fecd42]/12 text-[#fecd42]",
  orange: "border-[#f99a18]/35 bg-[#f99a18]/14 text-[#ffb34d]",
  red: "border-rose-400/35 bg-rose-500/14 text-rose-300",
  violet: "border-[#59cbe8]/35 bg-[#59cbe8]/12 text-[#6ce0ff]",
  gray: "border-border bg-white/[0.04] text-muted-foreground",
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
