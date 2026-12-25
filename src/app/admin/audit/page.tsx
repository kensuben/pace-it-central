import { AuditViewer } from "@/components/admin/audit-viewer";
import { AppShell } from "@/components/app-shell";

export default function AdminAuditPage() {
  return (
    <AppShell>
      <AuditViewer />
    </AppShell>
  );
}
