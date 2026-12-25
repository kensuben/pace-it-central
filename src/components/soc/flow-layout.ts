// Pure geometry and routing for the Vigil alert-flow Sankey.

export const OUTCOME_KEYS = [
  "RESOLVED_AUTO",
  "CLOSED_HUMAN",
  "STILL_WORKING",
  "ON_CASE",
  "NEEDS_YOU",
  "DISMISSED_NOISE",
  "EXCLUDED",
  "WAITING_TRIAGE",
  "NOT_PICKED_UP",
] as const;
export type OutcomeKey = (typeof OUTCOME_KEYS)[number];

export const OUTCOME_META: Record<
  OutcomeKey,
  { label: string; color: string }
> = {
  RESOLVED_AUTO: { label: "Resolved automatically", color: "#10b981" },
  CLOSED_HUMAN: { label: "Closed by a person", color: "#8b5cf6" },
  STILL_WORKING: { label: "Still working", color: "#06b6d4" },
  ON_CASE: { label: "On a case, no run going", color: "#f59e0b" },
  NEEDS_YOU: { label: "Needs you", color: "#f43f5e" },
  DISMISSED_NOISE: { label: "Dismissed as noise", color: "#94a3b8" },
  EXCLUDED: { label: "Excluded", color: "#64748b" },
  WAITING_TRIAGE: { label: "Waiting for triage", color: "#fbbf24" },
  NOT_PICKED_UP: { label: "Not picked up", color: "#a1a1aa" },
};

export type FlowRangeKey = "today" | "7d" | "30d" | "all";

/** The alert queue cannot filter by triage outcome, so alert links carry the time window only. */
export function outcomeHref(outcome: OutcomeKey, range: FlowRangeKey): string {
  const caseStatus: Partial<Record<OutcomeKey, string>> = {
    RESOLVED_AUTO: "RESOLVED",
    CLOSED_HUMAN: "CLOSED",
    STILL_WORKING: "INVESTIGATING",
    ON_CASE: "OPEN",
    NEEDS_YOU: "NEEDS_APPROVAL",
  };
  const status = caseStatus[outcome];
  if (status) return `/soc/cases?status=${status}`;
  const timeRange = { today: "24h", "7d": "7d", "30d": "30d", all: "30d" }[
    range
  ];
  return `/soc/alerts?timeRange=${timeRange}`;
}

export const FLOW_WIDTH = 1000;
export const ROW_HEIGHT = 62;
const MAX_STROKE = 42;
const MIN_STROKE = 1.5;

export function strokeFor(count: number, total: number): number {
  if (count <= 0 || total <= 0) return 0;
  return Math.max(MIN_STROKE, Math.min(1, count / total) * MAX_STROKE);
}

/** Cubic bezier with horizontal tangents at both ends. */
export function flowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

export function rowCenters(count: number, height: number): number[] {
  const slot = height / Math.max(1, count);
  return Array.from({ length: count }, (_, index) => slot * index + slot / 2);
}

export type FlowFocus =
  { kind: "source"; id: string } | { kind: "outcome"; id: OutcomeKey } | null;

export interface FlowLink {
  sourceId: string;
  outcome: OutcomeKey;
  count: number;
}

/** Which source and outcome ribbons stay lit for the hovered node. Null means "all". */
export function highlighted(focus: FlowFocus, links: FlowLink[]) {
  if (!focus) return null;
  const matching = links.filter(
    (l) =>
      l.count > 0 &&
      (focus.kind === "source"
        ? l.sourceId === focus.id
        : l.outcome === focus.id),
  );
  return {
    sources: new Set<string>(
      focus.kind === "source" ? [focus.id] : matching.map((l) => l.sourceId),
    ),
    outcomes: new Set<OutcomeKey>(
      focus.kind === "outcome" ? [focus.id] : matching.map((l) => l.outcome),
    ),
  };
}
