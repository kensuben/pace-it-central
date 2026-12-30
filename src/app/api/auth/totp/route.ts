import QRCode from "qrcode";
import { z } from "zod";

import { recordAuthEvent, requireAuth, requiresTotpSetup } from "@/server/auth";
import {
  buildOtpAuthUri,
  formatSecretForDisplay,
  generateTotpSecret,
  verifyTotpCode,
} from "@/server/auth/totp";
import { decryptSecret, encryptSecret, verifyPassword } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

export const dynamic = "force-dynamic";

const postBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup") }),
  z.object({
    action: z.literal("enable"),
    code: z.string().trim().min(6).max(16),
  }),
  z.object({
    action: z.literal("disable"),
    password: z.string().min(1).max(256),
    code: z.string().trim().min(6).max(16),
  }),
]);

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    const dbUser = await getPrismaClient().user.findUnique({
      where: { id: user.id },
      select: { totpEnabled: true, totpEnabledAt: true },
    });
    if (!dbUser) {
      throw new AppError("NOT_FOUND", "Account not found.", 404);
    }
    return apiSuccess({ enabled: dbUser.totpEnabled, enabledAt: dbUser.totpEnabledAt });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuth(request);
    const json: unknown = await request.json().catch(() => null);
    const parsed = postBodySchema.safeParse(json);
    if (!parsed.success) {
      throw new AppError("INVALID_REQUEST", "Invalid 2FA request payload.", 400);
    }

    const prisma = getPrismaClient();

    if (parsed.data.action === "setup") {
      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { totpEnabled: true, email: true, username: true },
      });
      if (!dbUser) throw new AppError("NOT_FOUND", "Account not found.", 404);
      if (dbUser.totpEnabled) {
        throw new AppError("TOTP_ALREADY_ENABLED", "2FA is already enabled on this account.", 409);
      }

      const secret = generateTotpSecret();
      await prisma.user.update({
        where: { id: user.id },
        data: { totpSecretEnc: encryptSecret(secret), totpEnabled: false, totpEnabledAt: null },
      });

      const otpauthUri = buildOtpAuthUri({
        accountName: dbUser.email || dbUser.username,
        secret,
      });
      const qrSvg = await QRCode.toString(otpauthUri, {
        type: "svg",
        margin: 2,
        width: 220,
        color: { dark: "#0c2340", light: "#ffffff" },
      });

      return apiSuccess({
        secret,
        formattedSecret: formatSecretForDisplay(secret),
        otpauthUri,
        qrSvg,
      });
    }

    if (parsed.data.action === "enable") {
      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { totpEnabled: true, totpSecretEnc: true },
      });
      if (!dbUser) throw new AppError("NOT_FOUND", "Account not found.", 404);
      if (dbUser.totpEnabled) {
        throw new AppError("TOTP_ALREADY_ENABLED", "2FA is already enabled on this account.", 409);
      }
      if (!dbUser.totpSecretEnc) {
        throw new AppError("TOTP_NOT_INITIALIZED", "Start 2FA setup first.", 400);
      }

      const secret = decryptSecret(dbUser.totpSecretEnc);
      if (!verifyTotpCode(secret, parsed.data.code)) {
        throw new AppError(
          "INVALID_TOTP",
          "Invalid verification code. Check your authenticator app clock and try again.",
          400,
        );
      }

      const enabledAt = new Date();
      await prisma.user.update({
        where: { id: user.id },
        data: { totpEnabled: true, totpEnabledAt: enabledAt },
      });
      await recordAuthEvent("TOTP_ENABLED", user.id, user.username);
      return apiSuccess({ enabled: true, enabledAt });
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true, totpEnabled: true, totpSecretEnc: true },
    });
    if (!dbUser) throw new AppError("NOT_FOUND", "Account not found.", 404);
    if (!dbUser.totpEnabled || !dbUser.totpSecretEnc) {
      throw new AppError("TOTP_NOT_ENABLED", "2FA is not enabled.", 400);
    }

    if (requiresTotpSetup({ role: user.role, totpEnabled: false }, "PASSWORD")) {
      throw new AppError("TOTP_REQUIRED", "2FA is mandatory for this role and cannot be disabled.", 403);
    }

    const passwordOk = verifyPassword(parsed.data.password, dbUser.passwordHash);
    const codeOk = verifyTotpCode(decryptSecret(dbUser.totpSecretEnc), parsed.data.code);
    if (!passwordOk || !codeOk) {
      throw new AppError("INVALID_CREDENTIALS", "Invalid password or authenticator code.", 401);
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { totpSecretEnc: null, totpEnabled: false, totpEnabledAt: null },
    });
    await recordAuthEvent("TOTP_DISABLED", user.id, user.username);
    return apiSuccess({ enabled: false });
  } catch (error) {
    return apiError(error);
  }
}
