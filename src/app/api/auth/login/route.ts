import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createSessionForUser,
  recordAuthEvent,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/server/auth";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { verifyTotpCode } from "@/server/auth/totp";
import { decryptSecret, hashPassword, verifyPassword } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError } from "@/server/http/apiResponse";

const bodySchema = z.object({
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
  totpCode: z.string().trim().max(16).optional(),
});

const WINDOW_MS = 15 * 60 * 1000;
const perClient = createRateLimiter(5, WINDOW_MS);
const perAccount = createRateLimiter(20, WINDOW_MS);
// Verified against for unknown users so response timing does not reveal accounts.
let dummyHash: string | undefined;

export async function POST(request: Request) {
  try {
    const json: unknown = await request.json().catch(() => null);
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      throw new AppError("INVALID_REQUEST", "Username and password are required.", 400);
    }
    const identifier = parsed.data.username.toLowerCase();
    const ipAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const clientKey = `${ipAddress}|${identifier}`;
    const clientAllowed = perClient.hit(clientKey);
    if (!clientAllowed || !perAccount.hit(identifier)) {
      throw new AppError("RATE_LIMITED", "Too many sign-in attempts. Try again later.", 429);
    }

    const user = await getPrismaClient().user.findFirst({
      where: {
        OR: [
          { username: { equals: identifier, mode: "insensitive" } },
          { email: { equals: identifier, mode: "insensitive" } },
        ],
      },
    });
    dummyHash ??= hashPassword("unused-timing-equalizer");
    const passwordMatches = verifyPassword(parsed.data.password, user?.passwordHash ?? dummyHash);
    if (!user || !user.isActive || !passwordMatches) {
      await recordAuthEvent("LOGIN_FAILED", user?.id ?? null, identifier);
      throw new AppError("INVALID_CREDENTIALS", "Invalid username or password.", 401);
    }

    if (user.totpEnabled && user.totpSecretEnc) {
      if (!parsed.data.totpCode) {
        return NextResponse.json(
          { authenticated: false, requiresTotp: true },
          { status: 200, headers: { "Cache-Control": "no-store" } },
        );
      }
      const totpValid = verifyTotpCode(decryptSecret(user.totpSecretEnc), parsed.data.totpCode);
      if (!totpValid) {
        await recordAuthEvent("LOGIN_TOTP_FAILED", user.id, user.username);
        throw new AppError("INVALID_TOTP", "Mã xác thực 2FA không đúng hoặc đã hết hạn.", 401);
      }
    }

    const cookie = await createSessionForUser(user, {
      ipAddress,
      userAgent: request.headers.get("user-agent"),
    });
    await getPrismaClient().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await recordAuthEvent("LOGIN", user.id, user.username);
    perClient.reset(clientKey);
    perAccount.reset(identifier);

    const { id, username, email, name, role, totpEnabled } = user;
    const response = NextResponse.json(
      { authenticated: true, user: { id, username, email, name, role, totpEnabled } },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(SESSION_COOKIE_NAME, cookie, sessionCookieOptions());
    return response;
  } catch (error) {
    return apiError(error);
  }
}
