import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { encryptSecret } from "@/server/crypto";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import {
  assertOrgUnitRefs,
  dateInput,
  isExpiringSoon,
  type ItamActor,
  moneyInput,
  optionalId,
  optionalText,
  parseInput,
  requiredText,
  runMutation,
  writeAudit,
} from "./organizationService";

const contractShape = {
  contractNumber: requiredText(64),
  title: requiredText(200),
  vendorName: requiredText(200),
  kind: z.enum(["WARRANTY", "SUPPORT", "MAINTENANCE", "LEASE", "OTHER"]),
  startDate: dateInput,
  endDate: dateInput,
  costVnd: moneyInput.nullable().optional(),
  orgUnitId: optionalId,
  notes: optionalText(4000),
};
const createContractSchema = z.strictObject(contractShape);
const updateContractSchema = z.strictObject(contractShape).partial();

const seats = z.number().int().min(0).max(1_000_000);
const licenseShape = {
  name: requiredText(200),
  vendor: requiredText(200),
  /** Write-only. Omitted or blank keeps the stored key; null removes it. */
  licenseKey: z.string().trim().max(2000).nullable().optional(),
  seatsTotal: seats.optional(),
  seatsUsed: seats.optional(),
  expiryDate: dateInput.nullable().optional(),
  costVnd: moneyInput.nullable().optional(),
  contractId: optionalId,
};
const createLicenseSchema = z.strictObject(licenseShape);
const updateLicenseSchema = z.strictObject(licenseShape).partial();

/** Strips the ciphertext: nothing outside this service ever sees the stored key. */
export function toPublicLicense<T extends { licenseKeyEnc: string | null; expiryDate: Date | null }>(license: T) {
  const { licenseKeyEnc, ...rest } = license;
  return {
    ...rest,
    licenseKeyConfigured: Boolean(licenseKeyEnc),
    expiringSoon: isExpiringSoon(rest.expiryDate),
  };
}

const withExpiry = <T extends { endDate: Date }>(contract: T) => ({
  ...contract,
  expiringSoon: isExpiringSoon(contract.endDate),
});

export async function listContracts() {
  const contracts = await getPrismaClient().contract.findMany({
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      _count: { select: { licenses: true } },
    },
    orderBy: [{ endDate: "asc" }, { id: "asc" }],
  });
  return contracts.map(withExpiry);
}

export async function listLicenses() {
  const licenses = await getPrismaClient().softwareLicense.findMany({
    include: { contract: { select: { id: true, contractNumber: true, title: true } } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return licenses.map(toPublicLicense);
}

function assertDateOrder(startDate: Date, endDate: Date) {
  if (endDate < startDate) {
    throw new AppError("INVALID_CONTRACT_DATES", "endDate must not be before startDate.", 400);
  }
}

export async function createContract(input: unknown, actor: ItamActor) {
  const data = parseInput(createContractSchema, input);
  assertDateOrder(data.startDate, data.endDate);
  return runMutation(async (tx) => {
    await assertOrgUnitRefs(tx, data);
    const created = await tx.contract.create({ data });
    await writeAudit(tx, actor, "CONTRACT_CREATE", "Contract", created.id, undefined, created);
    return withExpiry(created);
  });
}

export async function updateContract(id: string, input: unknown, actor: ItamActor) {
  const data = parseInput(updateContractSchema, input);
  return runMutation(async (tx) => {
    const before = await tx.contract.findUnique({ where: { id } });
    if (!before) throw new AppError("CONTRACT_NOT_FOUND", "Contract was not found.", 404);
    assertDateOrder(data.startDate ?? before.startDate, data.endDate ?? before.endDate);
    await assertOrgUnitRefs(tx, data);
    const updated = await tx.contract.update({ where: { id }, data });
    await writeAudit(tx, actor, "CONTRACT_UPDATE", "Contract", id, before, updated);
    return withExpiry(updated);
  });
}

export async function deleteContract(id: string, actor: ItamActor) {
  return runMutation(async (tx) => {
    const before = await tx.contract.findUnique({ where: { id } });
    if (!before) throw new AppError("CONTRACT_NOT_FOUND", "Contract was not found.", 404);
    await tx.contract.delete({ where: { id } });
    await writeAudit(tx, actor, "CONTRACT_DELETE", "Contract", id, before);
    return { id };
  });
}

function assertSeats(used: number, total: number) {
  if (used > total) throw new AppError("INVALID_SEATS", "seatsUsed must not exceed seatsTotal.", 400);
}

async function assertContractExists(tx: Prisma.TransactionClient, contractId: string | null | undefined) {
  if (contractId && !(await tx.contract.findUnique({ where: { id: contractId }, select: { id: true } }))) {
    throw new AppError("CONTRACT_NOT_FOUND", "contractId: contract was not found.", 404);
  }
}

function encryptedKey(licenseKey: string | null | undefined): string | null | undefined {
  if (licenseKey === null) return null;
  return licenseKey ? encryptSecret(licenseKey) : undefined;
}

export async function createLicense(input: unknown, actor: ItamActor) {
  const { licenseKey, ...data } = parseInput(createLicenseSchema, input);
  assertSeats(data.seatsUsed ?? 0, data.seatsTotal ?? 1);
  const licenseKeyEnc = encryptedKey(licenseKey);
  return runMutation(async (tx) => {
    await assertContractExists(tx, data.contractId);
    const created = toPublicLicense(await tx.softwareLicense.create({ data: { ...data, licenseKeyEnc } }));
    await writeAudit(tx, actor, "LICENSE_CREATE", "SoftwareLicense", created.id, undefined, created);
    return created;
  });
}

export async function updateLicense(id: string, input: unknown, actor: ItamActor) {
  const { licenseKey, ...data } = parseInput(updateLicenseSchema, input);
  const licenseKeyEnc = encryptedKey(licenseKey);
  return runMutation(async (tx) => {
    const before = await tx.softwareLicense.findUnique({ where: { id } });
    if (!before) throw new AppError("LICENSE_NOT_FOUND", "License was not found.", 404);
    assertSeats(data.seatsUsed ?? before.seatsUsed, data.seatsTotal ?? before.seatsTotal);
    await assertContractExists(tx, data.contractId);
    const updated = toPublicLicense(
      await tx.softwareLicense.update({ where: { id }, data: { ...data, licenseKeyEnc } }),
    );
    await writeAudit(tx, actor, "LICENSE_UPDATE", "SoftwareLicense", id, toPublicLicense(before), {
      ...updated,
      licenseKeyChanged: licenseKeyEnc !== undefined,
    });
    return updated;
  });
}

export async function deleteLicense(id: string, actor: ItamActor) {
  return runMutation(async (tx) => {
    const before = await tx.softwareLicense.findUnique({ where: { id } });
    if (!before) throw new AppError("LICENSE_NOT_FOUND", "License was not found.", 404);
    await tx.softwareLicense.delete({ where: { id } });
    await writeAudit(tx, actor, "LICENSE_DELETE", "SoftwareLicense", id, toPublicLicense(before));
    return { id };
  });
}
