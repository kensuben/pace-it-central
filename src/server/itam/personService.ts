import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

import {
  assertOrgUnitRefs,
  booleanParam,
  idSchema,
  type ItamActor,
  optionalId,
  optionalText,
  paginationShape,
  parseInput,
  requiredText,
  runMutation,
  writeAudit,
} from "./organizationService";

const personShape = {
  fullName: requiredText(200),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  employeeCode: optionalText(64),
  phone: optionalText(64),
  title: optionalText(200),
  departmentId: optionalId,
  locationId: optionalId,
  isActive: z.boolean().optional(),
};
const createPersonSchema = z.strictObject(personShape);
const updatePersonSchema = z.strictObject(personShape).partial();
const listPeopleSchema = z.object({
  search: z.string().trim().max(200).optional(),
  departmentId: idSchema.optional(),
  locationId: idSchema.optional(),
  isActive: booleanParam.optional(),
  ...paginationShape,
});

const personInclude = {
  department: { select: { id: true, code: true, name: true } },
  location: { select: { id: true, code: true, name: true } },
  _count: { select: { assets: true } },
} satisfies Prisma.PersonInclude;

export async function listPeople(filters: unknown = {}) {
  const { search, departmentId, locationId, isActive, page, pageSize } = parseInput(listPeopleSchema, filters);
  const contains = { contains: search ?? "", mode: "insensitive" as const };
  const where: Prisma.PersonWhereInput = {
    departmentId,
    locationId,
    isActive,
    ...(search ? { OR: [{ fullName: contains }, { email: contains }, { employeeCode: contains }] } : {}),
  };
  const prisma = getPrismaClient();
  const [items, total] = await Promise.all([
    prisma.person.findMany({
      where,
      include: personInclude,
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.person.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function getPerson(id: string) {
  const person = await getPrismaClient().person.findUnique({
    where: { id },
    include: { ...personInclude, assets: { select: { id: true, assetTag: true, name: true, status: true } } },
  });
  if (!person) throw new AppError("PERSON_NOT_FOUND", "Person was not found.", 404);
  return person;
}

export async function createPerson(input: unknown, actor: ItamActor) {
  const data = parseInput(createPersonSchema, input);
  return runMutation(async (tx) => {
    await assertOrgUnitRefs(tx, data);
    const created = await tx.person.create({ data });
    await writeAudit(tx, actor, "PERSON_CREATE", "Person", created.id, undefined, created);
    return created;
  });
}

export async function updatePerson(id: string, input: unknown, actor: ItamActor) {
  const data = parseInput(updatePersonSchema, input);
  return runMutation(async (tx) => {
    const before = await tx.person.findUnique({ where: { id } });
    if (!before) throw new AppError("PERSON_NOT_FOUND", "Person was not found.", 404);
    await assertOrgUnitRefs(tx, data);
    const updated = await tx.person.update({ where: { id }, data });
    await writeAudit(tx, actor, "PERSON_UPDATE", "Person", id, before, updated);
    return updated;
  });
}

/** A person who still holds assets is only deleted with `detach`, which unassigns them. */
export async function deletePerson(id: string, actor: ItamActor, options: { detach?: boolean } = {}) {
  return runMutation(async (tx) => {
    const before = await tx.person.findUnique({ where: { id } });
    if (!before) throw new AppError("PERSON_NOT_FOUND", "Person was not found.", 404);
    const assets = await tx.assetProfile.count({ where: { ownerId: id } });
    if (assets > 0) {
      if (!options.detach) {
        throw new AppError(
          "PERSON_HAS_ASSETS",
          `Person still owns ${assets} assets. Retry with detach=true to unassign them.`,
          409,
        );
      }
      await tx.assetProfile.updateMany({ where: { ownerId: id }, data: { ownerId: null } });
    }
    await tx.person.delete({ where: { id } });
    await writeAudit(tx, actor, "PERSON_DELETE", "Person", id, { ...before, detachedAssets: assets });
    return { id };
  });
}
