"use client";

import { AlertTriangle, CheckCircle2, Download, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useApi } from "@/components/soc/hooks";
import {
  MitreHeatmap,
  type MitreStats,
  type RuleCoverage,
} from "@/components/soc/mitre-heatmap";
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  Loading,
  PageHeader,
  Panel,
  Select,
  SlideOverDrawer,
  StatTile,
  Unavailable,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { CoverageCell, MitreCoverageReport, MitreData } from "@/server/soc/mitreService";

const VIEWS = [
  ["coverage", "PACE Coverage"],
  ["observed", "Observed"],
  ["gaps", "Gaps & Tests"],
  ["matrix", "Full Matrix"],
] as const;

type ViewMode = (typeof VIEWS)[number][0];

const TIME_CHOICES = [
  ["24h", "Last 24h"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;

interface CoverageApiPayload {
  timeRange: string;
  attackVersion: string;
  source: string;
  tacticCount: number;
  coverage: MitreCoverageReport;
  navigatorLayer: Record<string, unknown>;
}

function CellBadge({ cell }: { cell: CoverageCell }) {
  if (cell.state === "N/A") {
    return <span className="text-[11px] text-muted-foreground/50">—</span>;
  }
  const cls =
    cell.state === "VALIDATED"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
      : cell.state === "READY"
        ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
        : cell.state === "GAP"
          ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
          : "border-amber-500/40 bg-amber-500/15 text-amber-300";
  return (
    <Badge className={`text-[10px] ${cls}`}>
      {cell.state}
      {cell.observedCount > 0 ? ` · ${cell.observedCount}` : ""}
    </Badge>
  );
}

export function MitreView() {
  const [view, setView] = useState<ViewMode>("coverage");
  const [timeRange, setTimeRange] = useState("7d");
  const [selectedCell, setSelectedCell] = useState<{
    ruleCode: string;
    ruleName: string;
    owner: string | null;
    mitreTechniqueId: string | null;
    revision: number;
    cell: CoverageCell;
  } | null>(null);

  const matrix = useApi<MitreData>("/api/soc/mitre/data");
  const stats = useApi<MitreStats>(`/api/soc/mitre/stats?timeRange=${timeRange}`);
  const rules = useApi<{ rules: RuleCoverage[] }>("/api/soc/rules");
  const coverageApi = useApi<CoverageApiPayload>(`/api/soc/mitre/coverage?timeRange=${timeRange}`);

  const report = coverageApi.data?.coverage;

  const exportNavigator = () => {
    const layer = coverageApi.data?.navigatorLayer;
    if (!layer) return;
    const blob = new Blob([JSON.stringify(layer, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pace-mitre-coverage-${coverageApi.data?.attackVersion ?? "v20.2"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        description={`Auditable detection coverage (${coverageApi.data?.attackVersion ?? "v20.2"} · ${coverageApi.data?.tacticCount ?? 15} tactics) separated from observed alerts`}
        eyebrow="SOC Monitor"
        title="MITRE ATT&CK Coverage"
      >
        <Select
          label="Time range"
          onChange={setTimeRange}
          options={TIME_CHOICES}
          value={timeRange}
        />
        <Button
          disabled={!coverageApi.data?.navigatorLayer}
          onClick={exportNavigator}
          size="sm"
          type="button"
          variant="outline"
        >
          <Download size={14} /> Export Navigator JSON
        </Button>
      </PageHeader>

      <ErrorBanner message={matrix.error ?? stats.error ?? rules.error ?? coverageApi.error} />
      {stats.data && !stats.data.available && (
        <Unavailable message={stats.data.message} />
      )}

      {report && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile
            hint={`${report.validatedPairs} / ${report.inScopePairs} approved pairs`}
            icon={<ShieldCheck size={16} />}
            label="Validated Coverage"
            tone="emerald"
            value={report.validatedPct !== null ? `${report.validatedPct}%` : "N/A"}
          />
          <StatTile
            hint="Detector & binding active"
            label="Ready Pairs"
            tone="cyan"
            value={report.readyPairs}
          />
          <StatTile
            hint="Approved behavior links"
            label="Mapped Pairs"
            value={report.mappedPairs}
          />
          <StatTile
            hint="Open remediation / test items"
            icon={<AlertTriangle size={16} />}
            label="Gaps & Tests Due"
            tone={report.gaps.length > 0 ? "amber" : "emerald"}
            value={report.gaps.length}
          />
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-1.5">
        {VIEWS.map(([key, label]) => (
          <Button
            aria-pressed={view === key}
            key={key}
            onClick={() => setView(key)}
            size="sm"
            type="button"
            variant={view === key ? "default" : "outline"}
          >
            {label}
          </Button>
        ))}
      </div>

      {view === "coverage" && (
        <Panel
          description="Scenario × Platform matrix. Coverage counts ONLY Validated pairs (tested within 30d on current revision); observed alerts never inflate coverage."
          title="PACE Coverage Matrix"
        >
          {!report ? (
            !coverageApi.error && <Loading />
          ) : report.rows.length === 0 ? (
            <EmptyState
              hint="Sync Release A Catalog in /soc/rules to populate coverage scenarios."
              title="No coverage rows yet"
            />
          ) : (
            <div className="max-h-[65vh] overflow-auto rounded-lg border border-border/60">
              <table className="w-full min-w-[54rem] text-left text-xs">
                <thead className="sticky top-0 z-20 bg-card/95 backdrop-blur-xs">
                  <tr className="border-b border-border">
                    <th className="sticky left-0 z-30 bg-card px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      Scenario / Rule
                    </th>
                    {report.platforms.map((platform) => (
                      <th
                        className="px-2.5 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground"
                        key={platform}
                      >
                        {platform}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr className="border-t border-border/50" key={row.code}>
                      <td className="sticky left-0 z-10 min-w-60 bg-card/95 px-3.5 py-2.5">
                        <div className="font-semibold text-foreground">
                          {row.code} · {row.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {row.mitreTechniqueId ?? "Ops"} · r{row.revision} · {row.owner ?? "Unassigned"}
                        </div>
                      </td>
                      {row.cells.map((cell) => (
                        <td className="px-2 py-2 text-center" key={cell.platform}>
                          {cell.state === "N/A" ? (
                            <span className="text-muted-foreground/40">—</span>
                          ) : (
                            <button
                              className="cursor-pointer transition-opacity hover:opacity-85"
                              onClick={() =>
                                setSelectedCell({
                                  ruleCode: row.code,
                                  ruleName: row.name,
                                  owner: row.owner,
                                  mitreTechniqueId: row.mitreTechniqueId,
                                  revision: row.revision,
                                  cell,
                                })
                              }
                              type="button"
                            >
                              <CellBadge cell={cell} />
                            </button>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {view === "gaps" && (
        <Panel
          description="Actionable backlog for missing telemetry, disabled detectors, untested rules, and expired validations"
          title={`Gaps & Tests (${report?.gaps.length ?? 0})`}
        >
          {!report ? (
            !coverageApi.error && <Loading />
          ) : report.gaps.length === 0 ? (
            <EmptyState
              hint="All approved in-scope rules are validated within the 30-day window."
              title="No coverage gaps"
            />
          ) : (
            <DataTable
              headers={["Rule", "State", "MITRE", "Platforms", "Owner", "Reason", "Action"]}
            >
              {report.gaps.map((gap) => (
                <tr key={gap.code}>
                  <td>
                    <span className="font-semibold">{gap.code}</span>
                    <span className="block text-xs text-muted-foreground">{gap.name}</span>
                  </td>
                  <td>
                    <Badge
                      className={
                        gap.state === "MISSING_SOURCE" || gap.state === "DETECTOR_DISABLED"
                          ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                          : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                      }
                    >
                      {gap.state.replaceAll("_", " ")}
                    </Badge>
                  </td>
                  <td className="font-mono text-xs">{gap.mitreTechniqueId ?? "Ops"}</td>
                  <td className="text-xs">{gap.platforms.join(", ")}</td>
                  <td className="text-xs">{gap.owner ?? "Unassigned"}</td>
                  <td className="max-w-sm text-xs text-muted-foreground">{gap.reason}</td>
                  <td>
                    <Link
                      className="text-xs font-semibold text-[#59cbe8] hover:underline"
                      href="/soc/rules"
                    >
                      Open in Rules →
                    </Link>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </Panel>
      )}

      {(view === "observed" || view === "matrix") && (
        <Panel
          description={
            matrix.data?.source === "offline"
              ? "Offline: listing techniques referenced by local rules."
              : matrix.data?.source === "stale-cache"
                ? "Showing a cached copy of the ATT&CK catalogue."
                : undefined
          }
          title={view === "observed" ? `Observed Techniques (${timeRange})` : `Full ATT&CK Matrix (${matrix.data?.version ?? "v20.2"})`}
        >
          {matrix.data ? (
            <MitreHeatmap
              key={view}
              matrix={matrix.data}
              observedOnlyDefault={view === "observed"}
              rules={rules.data?.rules ?? []}
              stats={stats.data}
            />
          ) : (
            !matrix.error && <Loading />
          )}
        </Panel>
      )}

      {selectedCell && (
        <SlideOverDrawer
          onClose={() => setSelectedCell(null)}
          subtitle={`Platform: ${selectedCell.cell.platform} · Revision r${selectedCell.revision}`}
          title={`${selectedCell.ruleCode} — ${selectedCell.ruleName}`}
        >
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Status:</span>
              <CellBadge cell={selectedCell.cell} />
            </div>
            <p>
              <span className="text-muted-foreground">Owner:</span>{" "}
              <strong>{selectedCell.owner ?? "Unassigned"}</strong>
            </p>
            <p>
              <span className="text-muted-foreground">MITRE Technique:</span>{" "}
              <code>{selectedCell.mitreTechniqueId ?? "Ops / Unmapped"}</code>
            </p>
            <p>
              <span className="text-muted-foreground">Observed findings ({timeRange}):</span>{" "}
              <strong>{selectedCell.cell.observedCount.toLocaleString()}</strong>
            </p>
            {selectedCell.cell.gapReason ? (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                <strong>Gap reason:</strong> {selectedCell.cell.gapReason}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                <CheckCircle2 size={14} /> Validated within 30 days on current revision.
              </div>
            )}
            <Link
              className="inline-block text-xs font-semibold text-[#59cbe8] hover:underline"
              href="/soc/rules"
            >
              Manage rule & validation tests in /soc/rules →
            </Link>
          </div>
        </SlideOverDrawer>
      )}
    </>
  );
}
