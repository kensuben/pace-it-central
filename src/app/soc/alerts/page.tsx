import { AppShell } from "@/components/app-shell";

import { AlertsView } from "./alerts-view";

export default async function SocAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ timeRange?: string | string[] }>;
}) {
  const { timeRange } = await searchParams;
  const initial = typeof timeRange === "string" ? timeRange : "24h";
  return (
    <AppShell>
      <AlertsView initialTimeRange={initial} key={initial} />
    </AppShell>
  );
}
