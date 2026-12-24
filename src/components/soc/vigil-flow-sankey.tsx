"use client";

import { Radio, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import {
  FLOW_WIDTH,
  flowPath,
  highlighted,
  OUTCOME_KEYS,
  OUTCOME_META,
  outcomeHref,
  ROW_HEIGHT,
  rowCenters,
  strokeFor,
  type FlowFocus,
  type FlowLink,
  type FlowRangeKey,
  type OutcomeKey,
} from "./flow-layout";
import { ErrorBanner, Loading, Panel } from "./ui";

export interface FlowStats {
  range: FlowRangeKey;
  totalAlertsIn: number;
  sources: {
    id: string;
    name: string;
    type: string;
    isEnabled: boolean;
    count: number;
  }[];
  links: FlowLink[];
  outcomes: Record<OutcomeKey, number>;
  outcomeCaseCounts: Record<OutcomeKey, number>;
  openDecisionsCount: number;
  footer: {
    ticketsCreated: number;
    paused: number;
    stuck: number;
    incidents: number;
  };
}

const RANGES: { key: FlowRangeKey; label: string; description: string }[] = [
  { key: "today", label: "Today", description: "Alerts that occurred today" },
  { key: "7d", label: "7d", description: "Alerts from the last 7 days" },
  { key: "30d", label: "30d", description: "Alerts from the last 30 days" },
  { key: "all", label: "All", description: "Every alert ingested so far" },
];

const SOURCE_RIGHT = 200;
const CENTER_X = 450;
const RADIUS = 78;
const OUTCOME_X = 700;
const HEIGHT = ROW_HEIGHT * OUTCOME_KEYS.length;
const CENTER_Y = HEIGHT / 2;

const percent = (value: number, total: number) => `${(value / total) * 100}%`;

export function VigilFlowSankey({
  stats,
  range,
  onRangeChange,
  error,
}: {
  stats: FlowStats | null;
  range: FlowRangeKey;
  onRangeChange: (range: FlowRangeKey) => void;
  error: string | null;
}) {
  const [focus, setFocus] = useState<FlowFocus>(null);
  const description = RANGES.find((r) => r.key === range)!.description;

  return (
    <Panel
      actions={
        <div
          aria-label="Time window"
          className="flex gap-1 rounded-xl border p-1"
          role="group"
        >
          {RANGES.map((r) => (
            <Button
              aria-pressed={r.key === range}
              key={r.key}
              onClick={() => onRangeChange(r.key)}
              size="sm"
              type="button"
              variant={r.key === range ? "default" : "ghost"}
            >
              {r.label}
            </Button>
          ))}
        </div>
      }
      description={description}
      title="How alerts flow through Vigil AI"
    >
      <ErrorBanner message={error} />
      {!stats ? (
        !error && <Loading />
      ) : (
        <>
          {stats.totalAlertsIn === 0 && (
            <p
              className="mb-4 rounded-xl border border-dashed p-3 text-sm text-muted-foreground"
              role="status"
            >
              No alerts ingested yet — configure Wazuh &amp; start
              socTriageWorker (<code>npm run worker:soc-triage</code>).
            </p>
          )}
          <FlowDiagram
            focus={focus}
            onFocus={setFocus}
            range={range}
            stats={stats}
          />
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t pt-3 text-sm text-muted-foreground">
            {(
              [
                ["Ticket created", stats.footer.ticketsCreated],
                ["Paused", stats.footer.paused],
                ["Stuck", stats.footer.stuck],
                ["Incidents", stats.footer.incidents],
              ] as const
            ).map(([label, value]) => (
              <div className="flex gap-1.5" key={label}>
                <dt>{label}</dt>
                <dd className="font-bold text-foreground">
                  {value.toLocaleString()}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Panel>
  );
}

function FlowDiagram({
  stats,
  range,
  focus,
  onFocus,
}: {
  stats: FlowStats;
  range: FlowRangeKey;
  focus: FlowFocus;
  onFocus: (focus: FlowFocus) => void;
}) {
  const lit = highlighted(focus, stats.links);
  const total = stats.totalAlertsIn;
  const sourceY = rowCenters(stats.sources.length, HEIGHT);
  const outcomeY = rowCenters(OUTCOME_KEYS.length, HEIGHT);
  const clear = () => onFocus(null);

  return (
    <div className="overflow-x-auto">
      <div className="relative min-w-[50rem]" style={{ height: HEIGHT }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full"
          preserveAspectRatio="none"
          viewBox={`0 0 ${FLOW_WIDTH} ${HEIGHT}`}
        >
          {stats.sources.map((source, i) =>
            source.count > 0 ? (
              <path
                className="transition-opacity"
                d={flowPath(SOURCE_RIGHT, sourceY[i]!, CENTER_X, CENTER_Y)}
                fill="none"
                key={source.id}
                opacity={lit ? (lit.sources.has(source.id) ? 0.7 : 0.08) : 0.35}
                stroke="#2dd4bf"
                strokeWidth={strokeFor(source.count, total)}
              />
            ) : null,
          )}
          {OUTCOME_KEYS.map((key, i) =>
            stats.outcomes[key] > 0 ? (
              <path
                className="transition-opacity"
                d={flowPath(CENTER_X, CENTER_Y, OUTCOME_X, outcomeY[i]!)}
                fill="none"
                key={key}
                opacity={lit ? (lit.outcomes.has(key) ? 0.75 : 0.08) : 0.4}
                stroke={OUTCOME_META[key].color}
                strokeWidth={strokeFor(stats.outcomes[key], total)}
              />
            ) : null,
          )}
        </svg>

        {stats.sources.length === 0 && (
          <p className="absolute top-1/2 left-0 w-[19%] -translate-y-1/2 rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
            No alert source configured.
          </p>
        )}
        {stats.sources.map((source, i) => (
          <div
            className="absolute left-0 flex -translate-y-1/2 items-center gap-2 rounded-xl border bg-card px-3 py-2 transition-opacity"
            key={source.id}
            onBlur={clear}
            onFocus={() => onFocus({ kind: "source", id: source.id })}
            onMouseEnter={() => onFocus({ kind: "source", id: source.id })}
            onMouseLeave={clear}
            style={{
              top: percent(sourceY[i]!, HEIGHT),
              width: percent(SOURCE_RIGHT, FLOW_WIDTH),
              opacity: lit && !lit.sources.has(source.id) ? 0.35 : 1,
            }}
            tabIndex={0}
          >
            <Radio className="shrink-0 text-primary" size={16} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">
                {source.name}
              </span>
              {!source.isEnabled && (
                <span className="block text-[10px] text-muted-foreground">
                  disabled
                </span>
              )}
            </span>
            <span className="text-sm font-bold">
              {source.count.toLocaleString()}
            </span>
          </div>
        ))}

        <div
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            left: percent(CENTER_X, FLOW_WIDTH),
            width: RADIUS * 2,
            height: RADIUS * 2,
          }}
        >
          {total > 0 && (
            <span className="absolute inset-0 animate-ping rounded-full border border-primary/40 [animation-duration:2.5s] motion-reduce:hidden" />
          )}
          <span className="absolute -inset-3 rounded-full border border-primary/20" />
          <div className="relative flex size-full flex-col items-center justify-center rounded-full border-2 border-primary/60 bg-card text-center">
            <ShieldCheck className="text-primary" size={22} />
            <span className="text-3xl font-bold leading-tight">
              {total.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">alerts in</span>
            <span className="text-[10px] font-semibold text-primary">
              Vigil AI Engine
            </span>
          </div>
        </div>

        {OUTCOME_KEYS.map((key, i) => {
          const needsYou = key === "NEEDS_YOU";
          const cases = stats.outcomeCaseCounts[key];
          return (
            <Link
              className={`absolute right-0 flex h-14 -translate-y-1/2 items-center gap-3 rounded-lg pr-2 transition hover:bg-white/5 ${needsYou ? "border border-rose-500/50 bg-rose-500/10" : ""}`}
              href={outcomeHref(key, range)}
              key={key}
              onBlur={clear}
              onFocus={() => onFocus({ kind: "outcome", id: key })}
              onMouseEnter={() => onFocus({ kind: "outcome", id: key })}
              onMouseLeave={clear}
              style={{
                top: percent(outcomeY[i]!, HEIGHT),
                left: percent(OUTCOME_X, FLOW_WIDTH),
                opacity: lit && !lit.outcomes.has(key) ? 0.35 : 1,
              }}
            >
              <span
                className="h-full w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: OUTCOME_META[key].color }}
              />
              <span className="w-14 text-right text-xl font-bold">
                {stats.outcomes[key].toLocaleString()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">
                  {OUTCOME_META[key].label}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {cases.toLocaleString()} {cases === 1 ? "case" : "cases"}
                  {needsYou &&
                    ` · ${stats.openDecisionsCount.toLocaleString()} pending decisions`}
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
