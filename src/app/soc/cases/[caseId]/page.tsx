import { AppShell } from "@/components/app-shell";

import { CaseDetail } from "./case-detail";

export default async function SocCasePage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  return (
    <AppShell>
      <CaseDetail caseId={caseId} key={caseId} />
    </AppShell>
  );
}
