"use client";

import { useState } from "react";

import { useApi } from "@/components/soc/hooks";
import {
  MitreHeatmap,
  type MitreStats,
  type RuleCoverage,
} from "@/components/soc/mitre-heatmap";
import {
  ErrorBanner,
  Loading,
  PageHeader,
  Panel,
  Select,
  Unavailable,
} from "@/components/soc/ui";
import type { MitreData } from "@/server/soc/mitreService";

import { TIME_OPTIONS } from "../alerts/alerts-view";

export function MitreView() {
  const [timeRange, setTimeRange] = useState("7d");
  const matrix = useApi<MitreData>("/api/soc/mitre/data");
  const stats = useApi<MitreStats>(
    `/api/soc/mitre/stats?timeRange=${timeRange}`,
  );
  const rules = useApi<{ rules: RuleCoverage[] }>("/api/soc/rules");

  return (
    <>
      <PageHeader
        description="Observed tactics and techniques"
        title="MITRE ATT&CK"
      >
        <Select
          label="Time range"
          onChange={setTimeRange}
          options={TIME_OPTIONS}
          value={timeRange}
        />
      </PageHeader>
      <ErrorBanner message={matrix.error ?? stats.error ?? rules.error} />
      {stats.data && !stats.data.available && (
        <Unavailable message={stats.data.message} />
      )}
      <Panel
        description={
          matrix.data?.source === "offline"
            ? "Offline: the matrix lists only techniques referenced by local rules."
            : matrix.data?.source === "stale-cache"
              ? "Showing a cached copy of the ATT&CK catalogue."
              : undefined
        }
        title="ATT&CK matrix"
      >
        {matrix.data ? (
          <MitreHeatmap
            matrix={matrix.data}
            rules={rules.data?.rules ?? []}
            stats={stats.data}
          />
        ) : (
          !matrix.error && <Loading />
        )}
      </Panel>
    </>
  );
}
