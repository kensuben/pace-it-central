import type { Metadata } from "next";

import { AppShell } from "@/components/app-shell";
import { ItamIntegrationsPanel } from "@/components/admin/itam-integrations-panel";

export const metadata: Metadata = { title: "Integrations" };

export default function IntegrationsPage() {
  return (
    <AppShell>
      <ItamIntegrationsPanel />
    </AppShell>
  );
}
