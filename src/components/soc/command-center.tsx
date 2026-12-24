"use client";

import { useState } from "react";

import { AlertTrendChart } from "./alert-trend-chart";
import type { FlowRangeKey } from "./flow-layout";
import { GeoMap } from "./geo-map";
import { useApi } from "./hooks";
import { LiveAttackFeed } from "./live-attack-feed";
import { PageHeader, StatTile } from "./ui";
import { VigilFlowSankey, type FlowStats } from "./vigil-flow-sankey";

export function CommandCenter() {
  const [range, setRange] = useState<FlowRangeKey>("today");
  const { data: stats, error } = useApi<FlowStats>(
    `/api/soc/flow?range=${range}`,
    30_000,
  );
  const value = (n: number | undefined) =>
    n === undefined ? "—" : n.toLocaleString();

  return (
    <>
      <PageHeader
        description="Agentic AI triage with human-in-the-loop approvals"
        title="Vigil Command Center"
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          hint="In the selected window"
          label="Alerts in"
          value={value(stats?.totalAlertsIn)}
        />
        <StatTile
          hint="In the selected window"
          label="Resolved automatically"
          value={value(stats?.outcomes.RESOLVED_AUTO)}
        />
        <StatTile
          hint="Pending approvals, all time"
          label="Needs you"
          value={value(stats?.openDecisionsCount)}
        />
        <StatTile
          hint="High and critical cases opened"
          label="Incidents"
          value={value(stats?.footer.incidents)}
        />
      </div>
      <div className="space-y-6">
        <VigilFlowSankey
          error={error}
          onRangeChange={setRange}
          range={range}
          stats={stats}
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <AlertTrendChart />
          <LiveAttackFeed />
        </div>
        <GeoMap />
      </div>
    </>
  );
}
