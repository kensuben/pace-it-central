import { UsersManager } from "@/components/admin/users-manager";
import { AppShell } from "@/components/app-shell";

export default function AdminUsersPage() {
  return (
    <AppShell>
      <UsersManager />
    </AppShell>
  );
}
