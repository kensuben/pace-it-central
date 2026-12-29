import { NextResponse } from "next/server";

import { loadOidcConfig } from "@/server/auth/oidc";

export const dynamic = "force-dynamic";

export async function GET() {
  const config = await loadOidcConfig();
  return NextResponse.json(
    {
      enabled: Boolean(config?.enabled),
      providerName: config?.providerName ?? null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
