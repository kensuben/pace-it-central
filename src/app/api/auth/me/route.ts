import { NextResponse } from "next/server";

import { requireAuth } from "@/server/auth";
import { apiError } from "@/server/http/apiResponse";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    return NextResponse.json(
      { authenticated: true, user },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
