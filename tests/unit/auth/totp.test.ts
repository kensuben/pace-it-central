import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateUser } from "@/server/admin/usersService";
import { canAccess } from "@/server/auth/rbac";
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  formatSecretForDisplay,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "@/server/auth/totp";

const db = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  userSession: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => db }));

// RFC 6238 official SHA-1 test secret ("12345678901234567890")
const RFC_SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("RFC 6238 TOTP", () => {
  it("round-trips Base32 and rejects invalid characters", () => {
    const raw = Buffer.from("12345678901234567890", "utf8");
    const encoded = base32Encode(raw);
    expect(encoded).toBe(RFC_SECRET_B32);
    expect(base32Decode(encoded.toLowerCase()).toString("utf8")).toBe("12345678901234567890");
    expect(base32Decode("GEZD GNBV-GY3T QOJQ GEZD GNBV GY3T QOJQ=")).toEqual(raw);
    expect(() => base32Decode("INVALID!01")).toThrow(/Invalid Base32/);
  });

  it("matches official RFC 6238 SHA-1 test vectors", () => {
    expect(generateTotpCode(RFC_SECRET_B32, 59 * 1000)).toBe("287082");
    expect(generateTotpCode(RFC_SECRET_B32, 1111111109 * 1000)).toBe("081804");
    expect(generateTotpCode(RFC_SECRET_B32, 1234567890 * 1000)).toBe("005924");
  });

  it("verifies codes within ±1 step window and rejects ±2 or malformed codes", () => {
    const now = 1_700_000_000_000;
    const current = generateTotpCode(RFC_SECRET_B32, now);
    const prev = generateTotpCode(RFC_SECRET_B32, now - 30_000);
    const next = generateTotpCode(RFC_SECRET_B32, now + 30_000);
    const tooOld = generateTotpCode(RFC_SECRET_B32, now - 60_000);
    const tooNew = generateTotpCode(RFC_SECRET_B32, now + 60_000);

    expect(verifyTotpCode(RFC_SECRET_B32, current, 1, now)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET_B32, prev, 1, now)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET_B32, next, 1, now)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET_B32, `${current.slice(0, 3)} ${current.slice(3)}`, 1, now)).toBe(true);
    expect(verifyTotpCode(RFC_SECRET_B32, tooOld, 1, now)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET_B32, tooNew, 1, now)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET_B32, "12345", 1, now)).toBe(false);
    expect(verifyTotpCode(RFC_SECRET_B32, "abcdef", 1, now)).toBe(false);
  });

  it("generates random secrets, formatted groups, and valid otpauth URI", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(formatSecretForDisplay(secret)).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
    const uri = buildOtpAuthUri({ accountName: "admin@pace.edu.vn", secret });
    expect(uri).toContain("otpauth://totp/PACE%20IT%20Central%3Aadmin%40pace.edu.vn?");
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain("issuer=PACE+IT+Central");
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("TOTP RBAC and admin reset", () => {
  it("allows every authenticated role to manage their own 2FA", () => {
    for (const role of ["ADMIN", "SOC_ANALYST", "IT_ENGINEER", "VIEWER"] as const) {
      expect(canAccess(role, "GET", "/api/auth/totp")).toBe(true);
      expect(canAccess(role, "POST", "/api/auth/totp")).toBe(true);
    }
  });

  it("clears TOTP fields, revokes sessions, and never selects totpSecretEnc on resetTotp", async () => {
    const actor = {
      id: "admin-1",
      username: "root",
      email: "root@pace.edu.vn",
      name: "Root",
      role: "ADMIN" as const,
    };
    const target = {
      id: "user-2",
      username: "analyst",
      name: "Analyst",
      role: "SOC_ANALYST",
      isActive: true,
      totpEnabled: true,
    };
    db.user.findUnique.mockResolvedValue(target);
    db.user.update.mockResolvedValue({ ...target, totpEnabled: false, totpEnabledAt: null });

    await updateUser(target.id, { resetTotp: true }, actor);

    const updateArgs = db.user.update.mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({
      totpSecretEnc: null,
      totpEnabled: false,
      totpEnabledAt: null,
    });
    expect(updateArgs.select.totpSecretEnc).toBeUndefined();
    expect(db.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: target.id, revokedAt: null } }),
    );
    expect(db.auditLog.create.mock.calls[0][0].data.afterJson).toMatchObject({
      totpReset: true,
    });
  });
});
