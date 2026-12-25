"use client";

import { Download } from "lucide-react";
import { useState } from "react";

import { downloadCsv, errorMessage } from "@/components/soc/soc-utils";
import { ErrorBanner, PageHeader, Panel, Select } from "@/components/soc/ui";
import { Button } from "@/components/ui/button";

import {
  buildReport,
  type DateRange,
  type ReportType,
} from "./report-builders";

const RANGES = [
  ["24h", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
] as const;
const REPORTS: { type: ReportType; title: string; description: string }[] = [
  {
    type: "summary",
    title: "Summary",
    description: "Alert-flow outcomes and footer counters",
  },
  {
    type: "alerts",
    title: "Alerts",
    description: "Wazuh alerts in the window (up to 5,000)",
  },
  { type: "cases", title: "Cases", description: "Cases opened in the window" },
  {
    type: "agents",
    title: "Agents",
    description: "Current Wazuh agent inventory",
  },
  {
    type: "rules",
    title: "Rules",
    description: "Current detection and exclusion rules",
  },
];
const QUICK: { label: string; type: ReportType; range: DateRange }[] = [
  { label: "Daily summary", type: "summary", range: "24h" },
  { label: "Weekly alerts", type: "alerts", range: "7d" },
  { label: "Monthly cases", type: "cases", range: "30d" },
];

export function ReportsView() {
  const [range, setRange] = useState<DateRange>("7d");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function run(type: ReportType, dateRange: DateRange) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const report = await buildReport(type, dateRange);
      downloadCsv(report.filename, report.headers, report.rows);
      setStatus(
        [`${report.filename}: ${report.rows.length} rows.`, report.note]
          .filter(Boolean)
          .join(" "),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader description="CSV exports of live SOC data" title="Reports">
        <Select
          label="Date range"
          onChange={(value) => setRange(value as DateRange)}
          options={RANGES}
          value={range}
        />
      </PageHeader>
      <ErrorBanner message={error} />
      {status && (
        <p className="mb-4 rounded-xl border p-3 text-sm" role="status">
          {status}
        </p>
      )}
      <div className="space-y-6">
        <Panel title="Quick reports">
          <div className="flex flex-wrap gap-2">
            {QUICK.map((quick) => (
              <Button
                disabled={busy}
                key={quick.label}
                onClick={() => {
                  setRange(quick.range);
                  void run(quick.type, quick.range);
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                {quick.label}
              </Button>
            ))}
          </div>
        </Panel>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {REPORTS.map((report) => (
            <Panel key={report.type} title={report.title}>
              <p className="mb-4 text-sm text-muted-foreground">
                {report.description}
              </p>
              <Button
                disabled={busy}
                onClick={() => void run(report.type, range)}
                size="sm"
                type="button"
              >
                <Download size={15} /> Export CSV
              </Button>
            </Panel>
          ))}
        </div>
      </div>
    </>
  );
}
