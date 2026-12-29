import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import type { SessionUser } from "@/server/auth";
import { hashPassword } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

// Explicit allow-list: passwordHash and totpSecretEnc are never selected.
const USER_SELECT = {
  id: true,
  username: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  totpEnabled: true,
  totpEnabledAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

const role = z.enum(["ADMIN", "SOC_ANALYST", "IT_ENGINEER", "VIEWER"]);
const password = z.string().min(10, "Password must be at least 10 characters.").max(200);
const name = z.string().trim().min(1).max(120);

export const createUserSchema = z.strictObject({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,64}$/, "Use 3-64 letters, digits, dots, dashes or underscores."),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  name,
  role,
  password,
});

export const updateUserSchema = z
  .strictObject({
    name: name.optional(),
    role: role.optional(),
    isActive: z.boolean().optional(),
    newPassword: password.optional(),
    resetTotp: z.literal(true).optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), "Nothing to update.");

export function listUsers() {
  return getPrismaClient().user.findMany({ select: USER_SELECT, orderBy: { username: "asc" } });
}

function auditData(actor: SessionUser, action: string, entityId: string) {
  return { actorId: actor.id, actorUserId: actor.id, action, entityType: "User", entityId };
}

function snapshot(user: { username: string; name: string; role: string; isActive: boolean }) {
  return { username: user.username, name: user.name, role: user.role, isActive: user.isActive };
}

export async function createUser(input: unknown, actor: SessionUser) {
  const { password: plain, ...data } = createUserSchema.parse(input);
  const passwordHash = hashPassword(plain);
  return getPrismaClient().$transaction(async (tx) => {
    // Login matches case-insensitively, so uniqueness must too.
    const duplicate = await tx.user.findFirst({
      where: {
        OR: [
          { username: { equals: data.username, mode: "insensitive" } },
          { email: { equals: data.email, mode: "insensitive" } },
        ],
      },
      select: { id: true },
    });
    if (duplicate) throw new AppError("UNIQUE_CONSTRAINT", "That username or email is already in use.", 409);
    const user = await tx.user.create({ data: { ...data, passwordHash }, select: USER_SELECT });
    await tx.auditLog.create({
      data: { ...auditData(actor, "admin.user.create", user.id), afterJson: snapshot(user) },
    });
    return user;
  });
}

/** Serializable, so two concurrent requests cannot both remove "the other" last admin. */
async function guardedTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await getPrismaClient().$transaction(run, { isolationLevel: "Serializable" });
  } catch (error) {
    if ((error as { code?: string }).code === "P2034") {
      throw new AppError("CONCURRENT_UPDATE", "Another change happened at the same time. Try again.", 409);
    }
    throw error;
  }
}

async function loadTarget(tx: Prisma.TransactionClient, userId: string) {
  const target = await tx.user.findUnique({ where: { id: userId }, select: USER_SELECT });
  if (!target) throw new AppError("NOT_FOUND", "User not found.", 404);
  return target;
}

async function assertNotLastAdmin(tx: Prisma.TransactionClient, target: { id: string; role: string; isActive: boolean }) {
  if (target.role !== "ADMIN" || !target.isActive) return;
  const others = await tx.user.count({ where: { role: "ADMIN", isActive: true, id: { not: target.id } } });
  if (others === 0) {
    throw new AppError("LAST_ADMIN", "This is the last active administrator and cannot be removed.", 409);
  }
}

export async function updateUser(userId: string, input: unknown, actor: SessionUser) {
  const { newPassword, resetTotp, ...changes } = updateUserSchema.parse(input);
  const losesAdmin = changes.isActive === false || (changes.role !== undefined && changes.role !== "ADMIN");
  if (userId === actor.id && losesAdmin) {
    throw new AppError("SELF_LOCKOUT", "You cannot deactivate or demote your own account.", 409);
  }
  const passwordHash = newPassword === undefined ? undefined : hashPassword(newPassword);
  const totpPatch = resetTotp
    ? { totpSecretEnc: null, totpEnabled: false, totpEnabledAt: null }
    : {};

  return guardedTransaction(async (tx) => {
    const before = await loadTarget(tx, userId);
    if (losesAdmin) await assertNotLastAdmin(tx, before);
    const user = await tx.user.update({
      where: { id: userId },
      data: { ...changes, passwordHash, ...totpPatch },
      select: USER_SELECT,
    });
    if (passwordHash !== undefined || changes.isActive === false || resetTotp) {
      await tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await tx.auditLog.create({
      data: {
        ...auditData(actor, "admin.user.update", userId),
        beforeJson: snapshot(before),
        afterJson: {
          ...snapshot(user),
          passwordReset: passwordHash !== undefined,
          totpReset: Boolean(resetTotp),
        },
      },
    });
    return user;
  });
}

export async function deleteUser(userId: string, actor: SessionUser) {
  if (userId === actor.id) throw new AppError("SELF_LOCKOUT", "You cannot delete your own account.", 409);
  return guardedTransaction(async (tx) => {
    const before = await loadTarget(tx, userId);
    await assertNotLastAdmin(tx, before);
    // Sessions are removed by the ON DELETE CASCADE relation.
    await tx.user.delete({ where: { id: userId } });
    await tx.auditLog.create({
      data: { ...auditData(actor, "admin.user.delete", userId), beforeJson: snapshot(before) },
    });
    return { id: userId };
  });
}
