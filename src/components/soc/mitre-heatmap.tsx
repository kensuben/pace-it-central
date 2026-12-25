"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { MitreData } from "@/server/soc/mitreService";

import { coveredTactics, mitreTacticUrl, mitreTechniqueUrl } from "./soc-utils";
import { Badge, EmptyState, Modal } from "./ui";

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
}: {
  matrix: MitreData;
  stats: MitreStats | null;
  rules: RuleCoverage[];
}) {
  const [activeOnly, setActiveOnly] = useState(true);
  const [selected, setSelected] = useState<Selected | null>(null);

  const counts = new Map((stats?.techniques ?? []).map((t) => [t.id, t.count]));
  // A parent cell also reflects hits on its sub-techniques.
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

  const columns = matrix.tactics
    .map((tactic) => ({
      ...tactic,
      techniques: tactic.techniques.filter(
        (t) => !activeOnly || countFor(t.id) > 0,
      ),
    }))
    .filter((tactic) => !activeOnly || tactic.techniques.length > 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {covered.size} of {matrix.tactics.length} tactics covered by enabled
          detection rules
        </p>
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
              {value ? "Active Only" : "Full Matrix"}
            </Button>
          ))}
        </div>
      </div>
      {columns.length === 0 ? (
        <EmptyState
          hint="Switch to Full Matrix to browse all techniques."
          title="No techniques observed in this time range"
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
                    <span className="block text-xs font-bold">
                      {tactic.name}
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    {tactic.id} · {tacticCounts.get(tactic.name) ?? 0} alerts
                  </span>
                  {covered.has(tactic.name) && (
                    <Badge className="mt-1 border-emerald-500/40 text-[10px] text-emerald-300">
                      rule coverage
                    </Badge>
                  )}
                </header>
                <ul className="max-h-[32rem] space-y-1 overflow-y-auto">
                  {tactic.techniques.map((technique) => {
                    const count = countFor(technique.id);
                    return (
                      <li key={technique.id}>
                        <button
                          className="w-full rounded-md border p-1.5 text-left text-[11px] hover:border-primary"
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
        <Modal
          onClose={() => setSelected(null)}
          title={`${selected.id} ${selected.name}`}
        >
          <div className="space-y-3 text-sm">
            <p>
              Tactic: <strong>{selected.tactic}</strong>
            </p>
            <p>
              Alerts in this time range (including sub-techniques):{" "}
              <strong>{countFor(selected.id).toLocaleString()}</strong>
            </p>
            <div>
              <p className="font-semibold">Detection rules</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {detection
                  .filter(
                    (r) =>
                      r.mitreTechniqueId === selected.id ||
                      r.mitreTechniqueId?.startsWith(`${selected.id}.`),
                  )
                  .map((r) => (
                    <li key={r.id}>
                      {r.code} — {r.name}
                    </li>
                  ))}
              </ul>
              {!detection.some(
                (r) =>
                  r.mitreTechniqueId?.split(".")[0] ===
                  selected.id.split(".")[0],
              ) && (
                <p className="text-muted-foreground">
                  No enabled rule maps to this technique.
                </p>
              )}
            </div>
            {mitreTechniqueUrl(selected.id) && (
              <a
                className="text-primary hover:underline"
                href={mitreTechniqueUrl(selected.id)!}
                rel="noreferrer noopener"
                target="_blank"
              >
                Open on attack.mitre.org
              </a>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
