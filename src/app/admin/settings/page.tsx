import { SettingsManager } from "@/components/admin/settings-manager";
import { AppShell } from "@/components/app-shell";

export default function AdminSettingsPage() {
  return (
    <AppShell>
      <SettingsManager />
    </AppShell>
  );
}
