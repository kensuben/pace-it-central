"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { MitreData } from "@/server/soc/mitreService";

import { coveredTactics, mitreTacticUrl, mitreTechniqueUrl } from "./soc-utils";
import { Badge, EmptyState, inputClass, SlideOverDrawer } from "./ui";

export interface MitreStats {
  available: boolean;
  message?: string;
  total: number;
  tactics: { id: string | null; name: string; count: number }[];
  techniques: { id: string; count: number }[];
}

export interface RuleCoverage {
  id: string;
  code: string;
  name: string;
  mitreTactic: string | null;
  mitreTechniqueId: string | null;
  enabled: boolean;
  isExclusion: boolean;
}

interface Selected {
  id: string;
  name: string;
  tactic: string;
}

export function MitreHeatmap({
  matrix,
  stats,
  rules,
  observedOnlyDefault = false,
}: {
  matrix: MitreData;
  stats: MitreStats | null;
  rules: RuleCoverage[];
  observedOnlyDefault?: boolean;
}) {
  const [activeOnly, setActiveOnly] = useState(observedOnlyDefault);
  const [query, setQuery] = useState("");
  const [collapseSub, setCollapseSub] = useState(true);
  const [selected, setSelected] = useState<Selected | null>(null);

  const counts = new Map((stats?.techniques ?? []).map((t) => [t.id, t.count]));
  const countFor = (id: string) =>
    [...counts].reduce(
      (sum, [key, value]) =>
        key === id || key.startsWith(`${id}.`) ? sum + value : sum,
      0,
    );
  const max = Math.max(1, ...counts.values());
  const tacticCounts = new Map(
    (stats?.tactics ?? []).map((t) => [t.name, t.count]),
  );
  const detection = rules.filter((r) => r.enabled && !r.isExclusion);
  const covered = coveredTactics(detection.map((r) => r.mitreTactic));
  const needle = query.trim().toLowerCase();

  const columns = matrix.tactics
    .map((tactic) => ({
      ...tactic,
      techniques: tactic.techniques.filter((t) => {
        if (collapseSub && t.id.includes(".")) return false;
        if (activeOnly && countFor(t.id) === 0) return false;
        if (needle && !t.id.toLowerCase().includes(needle) && !t.name.toLowerCase().includes(needle)) {
          return false;
        }
        return true;
      }),
    }))
    .filter((tactic) => (!activeOnly && !needle) || tactic.techniques.length > 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {covered.size} of {matrix.tactics.length} tactics ({matrix.version}) mapped by enabled rules
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Filter techniques"
            className={`${inputClass} h-8 w-48 text-xs`}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ID or name…"
            value={query}
          />
          <Button
            aria-pressed={collapseSub}
            onClick={() => setCollapseSub((v) => !v)}
            size="sm"
            type="button"
            variant={collapseSub ? "default" : "outline"}
          >
            {collapseSub ? "Sub-tech collapsed" : "Show sub-tech"}
          </Button>
          <div className="flex gap-1" role="group">
            {[true, false].map((value) => (
              <Button
                aria-pressed={activeOnly === value}
                key={String(value)}
                onClick={() => setActiveOnly(value)}
                size="sm"
                type="button"
                variant={activeOnly === value ? "default" : "outline"}
              >
                {value ? "Observed Only" : "All"}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {columns.length === 0 ? (
        <EmptyState
          hint="Switch to All or clear the search filter to browse techniques."
          title="No techniques match"
        />
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-2">
          {columns.map((tactic) => {
            const url = mitreTacticUrl(tactic.id);
            return (
              <section className="w-44 shrink-0" key={tactic.id}>
                <header className="mb-2 rounded-lg border bg-secondary p-2">
                  {url ? (
                    <a
                      className="block text-xs font-bold hover:text-primary"
                      href={url}
                      rel="noreferrer noopener"
                      target="_blank"
                    >
                      {tactic.name}
                    </a>
                  ) : (
                    <span className="block text-xs font-bold">{tactic.name}</span>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    {tactic.id} · {tacticCounts.get(tactic.name) ?? 0} alerts
                  </span>
                  {covered.has(tactic.name) && (
                    <Badge className="mt-1 border-emerald-500/40 text-[10px] text-emerald-300">
                      rule mapped
                    </Badge>
                  )}
                </header>
                <ul className="max-h-[32rem] space-y-1 overflow-y-auto">
                  {tactic.techniques.map((technique) => {
                    const count = countFor(technique.id);
                    return (
                      <li key={technique.id}>
                        <button
                          className="w-full cursor-pointer rounded-md border p-1.5 text-left text-[11px] hover:border-primary"
                          onClick={() =>
                            setSelected({ ...technique, tactic: tactic.name })
                          }
                          style={
                            count
                              ? {
                                  backgroundColor: `rgb(244 63 94 / ${0.15 + 0.55 * (count / max)})`,
                                }
                              : undefined
                          }
                          type="button"
                        >
                          <span className="block font-semibold">
                            {technique.name}
                          </span>
                          <span className="text-muted-foreground">
                            {technique.id}
                            {count > 0 && ` · ${count}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {selected && (
        <SlideOverDrawer
          onClose={() => setSelected(null)}
          subtitle={`Tactic: ${selected.tactic} · ATT&CK ${matrix.version}`}
          title={`${selected.id} ${selected.name}`}
        >
          <div className="space-y-4 text-sm">
            <p>
              Observed alerts in selected range (incl. sub-techniques):{" "}
              <strong>{countFor(selected.id).toLocaleString()}</strong>
            </p>
            <div>
              <p className="font-semibold">Mapped Detection Rules</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {detection
                  .filter(
                    (r) =>
                      r.mitreTechniqueId === selected.id ||
                      r.mitreTechniqueId?.startsWith(`${selected.id}.`),
                  )
                  .map((r) => (
                    <li key={r.id}>
                      <strong>{r.code}</strong> — {r.name}
                    </li>
                  ))}
              </ul>
              {!detection.some(
                (r) =>
                  r.mitreTechniqueId?.split(".")[0] ===
                  selected.id.split(".")[0],
              ) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  No enabled rule maps to this technique.
                </p>
              )}
            </div>
            {mitreTechniqueUrl(selected.id) && (
              <a
                className="inline-block text-xs font-semibold text-[#59cbe8] hover:underline"
                href={mitreTechniqueUrl(selected.id)!}
                rel="noreferrer noopener"
                target="_blank"
              >
                Open on attack.mitre.org ↗
              </a>
            )}
          </div>
        </SlideOverDrawer>
      )}
    </>
  );
}
