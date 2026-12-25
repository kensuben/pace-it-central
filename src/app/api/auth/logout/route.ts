import { NextResponse } from "next/server";

import {
  getSessionUser,
  recordAuthEvent,
  revokeSession,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/server/auth";
import { apiError } from "@/server/http/apiResponse";

// POST only: a GET handler would allow cross-site forced sign-out.
export async function POST(request: Request) {
  try {
    const user = await getSessionUser(request);
    await revokeSession(request);
    if (user) await recordAuthEvent("LOGOUT", user.id, user.username);

    const response = NextResponse.json(
      { authenticated: false },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(0));
    return response;
  } catch (error) {
    return apiError(error);
  }
}
