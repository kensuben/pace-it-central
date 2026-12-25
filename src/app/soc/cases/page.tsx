import { AppShell } from "@/components/app-shell";

import { CasesView } from "./cases-view";

export default async function SocCasesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const initial = typeof status === "string" ? status : "";
  return (
    <AppShell>
      {/* Keyed so that following another status link resets the tab. */}
      <CasesView initialStatus={initial} key={initial} />
    </AppShell>
  );
}
