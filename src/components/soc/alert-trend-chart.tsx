"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { useApi } from "./hooks";
import { toTrendSeries, type TrendPoint } from "./soc-utils";
import { EmptyState, ErrorBanner, Loading, Panel, Unavailable } from "./ui";

export const tooltipStyle = {
  contentStyle: {
    background: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: 12,
  },
  labelStyle: { color: "var(--foreground)" },
  itemStyle: { color: "var(--foreground)" },
};

export function AlertTrendChart() {
  const { data, error } = useApi<{
    available: boolean;
    message?: string;
    trends: TrendPoint[];
  }>("/api/soc/alerts/trends?days=7", 60_000);
  const series = toTrendSeries(data?.trends ?? []);
  const hasData = series.some((d) => d.critical + d.warning + d.info > 0);

  return (
    <Panel
      description="Critical = level 12+, Warning = 7–11, Info = below 7"
      title="Alert trend (7 days)"
    >
      <ErrorBanner message={error} />
      {data && !data.available && <Unavailable message={data.message} />}
      {!data ? (
        !error && <Loading />
      ) : !hasData ? (
        <EmptyState title="No alerts in the last 7 days" />
      ) : (
        <div className="h-64">
          <ResponsiveContainer height="100%" width="100%">
            <BarChart data={series}>
              <CartesianGrid
                stroke="var(--border)"
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="date"
                fontSize={12}
                stroke="var(--muted-foreground)"
              />
              <YAxis
                allowDecimals={false}
                fontSize={12}
                stroke="var(--muted-foreground)"
              />
              <Tooltip
                cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                {...tooltipStyle}
              />
              <Legend />
              <Bar
                dataKey="critical"
                fill="#f43f5e"
                name="Critical"
                stackId="a"
                stroke="var(--card)"
              />
              <Bar
                dataKey="warning"
                fill="#f59e0b"
                name="Warning"
                stackId="a"
                stroke="var(--card)"
              />
              <Bar
                dataKey="info"
                fill="#0ea5e9"
                name="Info"
                radius={[4, 4, 0, 0]}
                stackId="a"
                stroke="var(--card)"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}
