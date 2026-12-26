import { AppShell } from "@/components/app-shell";

import { AgentsConsole } from "./agents-console";

export const dynamic = "force-dynamic";

export default function SocAgentsPage() {
  return (
    <AppShell>
      <AgentsConsole />
    </AppShell>
  );
}
