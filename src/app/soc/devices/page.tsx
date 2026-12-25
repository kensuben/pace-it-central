import { AppShell } from "@/components/app-shell";

import { DeviceLinksClient } from "./device-links-client";

export const dynamic = "force-dynamic";

export default function SocDevicesPage() {
  return (
    <AppShell>
      <DeviceLinksClient />
    </AppShell>
  );
}
