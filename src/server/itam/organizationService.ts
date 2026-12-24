import { z } from "zod";

import { Prisma } from "@/generated/prisma/client";
import type { SessionUser } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";

// ---------------------------------------------------------------------------
// Helpers shared by the ITAM services and their route handlers.
// ---------------------------------------------------------------------------

export type ItamActor = Pick<SessionUser, "id" | "username">;

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const path = issue?.path.join(".");
  const message = issue ? `${path ? `${path}: ` : ""}${issue.message}` : "Invalid input.";
  throw new AppError("INVALID_INPUT", message, 400);
}

export const idSchema = z.string().trim().min(1).max(64);
export const requiredText = (max: number) => z.string().trim().min(1).max(max);
/** Blank strings are stored as null. */
export const optionalText = (max: number) =>
  z.string().trim().max(max).transform((value) => value || null).nullable().optional();
export const optionalId = idSchema.nullable().optional();
export const dateInput = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform((value) => new Date(value));
export const moneyInput = z.number().finite().min(0).max(1e15);
export const booleanParam = z.enum(["true", "false"]).transform((value) => value === "true");
export const paginationShape = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};

export const EXPIRY_WINDOW_DAYS = 60;

/** From the start of today (UTC, so date-only values expiring today count) to 60 days ahead. */
export function expiryWindow(now: Date = new Date()): { gte: Date; lte: Date } {
  const gte = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { gte, lte: new Date(now.getTime() + EXPIRY_WINDOW_DAYS * 86_400_000) };
}

export function isExpiringSoon(date: Date | null, now: Date = new Date()): boolean {
  if (!date) return false;
  const { gte, lte } = expiryWindow(now);
  return date >= gte && date <= lte;
}

/** Runs a mutation and its audit entry atomically. */
export async function runMutation<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await getPrismaClient().$transaction(work, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2034") {
      throw new AppError("WRITE_CONFLICT", "The record changed concurrently. Please retry.", 409);
    }
    throw error;
  }
}

function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}

/** `before` / `after` must already be free of secrets. */
export async function writeAudit(
  tx: Prisma.TransactionClient,
  actor: ItamActor,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: actor.username.slice(0, 128),
      actorUserId: actor.id,
      action,
      entityType,
      entityId,
      beforeJson: auditJson(before),
      afterJson: auditJson(after),
    },
  });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("INVALID_JSON", "The request body must be valid JSON.", 400);
  }
}

/** Query string as an object, ignoring blank values sent by empty form filters. */
export function queryParams(request: Request): Record<string, string> {
  return Object.fromEntries([...new URL(request.url).searchParams].filter(([, value]) => value !== ""));
}

// ---------------------------------------------------------------------------
// Organization units
// ---------------------------------------------------------------------------

const orgKind = z.enum(["ORGANIZATION", "LOCATION", "DEPARTMENT"]);
const orgShape = {
  code: requiredText(64),
  name: requiredText(200),
  kind: orgKind,
  parentId: optionalId,
  supportTeam: optionalText(200),
  description: optionalText(2000),
};
const createOrgSchema = z.strictObject(orgShape);
const updateOrgSchema = z.strictObject(orgShape).partial();

export interface OrgCounts {
  assetCount: number;
  personCount: number;
  activeDeviceCount: number;
  offlineDeviceCount: number;
}

interface OrgMembers {
  assets: Set<string>;
  people: Set<string>;
  active: Set<string>;
  offline: Set<string>;
}

const emptyMembers = (): OrgMembers => ({ assets: new Set(), people: new Set(), active: new Set(), offline: new Set() });

const toCounts = (members: OrgMembers): OrgCounts => ({
  assetCount: members.assets.size,
  personCount: members.people.size,
  activeDeviceCount: members.active.size,
  offlineDeviceCount: members.offline.size,
});

const OFFLINE_AGENT_STATUSES = new Set(["disconnected", "never_connected"]);

type OrgUnitRecord = Prisma.OrganizationUnitGetPayload<object>;
export type EnrichedOrgUnit = OrgUnitRecord & OrgCounts & { subtree: OrgCounts };
export type OrgTreeNode = EnrichedOrgUnit & { children: OrgTreeNode[] };

/**
 * Lists every unit with direct and subtree counts. Device state comes only from
 * a real Wazuh link; devices without one count as neither active nor offline.
 */
export async function listOrganizationUnits(): Promise<{ items: EnrichedOrgUnit[]; tree: OrgTreeNode[] }> {
  const prisma = getPrismaClient();
  const [units, assets, people] = await Promise.all([
    prisma.organizationUnit.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }] }),
    prisma.assetProfile.findMany({
      where: { OR: [{ orgUnitId: { not: null } }, { locationId: { not: null } }] },
      select: {
        id: true,
        orgUnitId: true,
        locationId: true,
        deviceInstanceId: true,
        deviceInstance: { select: { socLink: { select: { agentStatus: true } } } },
      },
    }),
    prisma.person.findMany({
      where: { OR: [{ departmentId: { not: null } }, { locationId: { not: null } }] },
      select: { id: true, departmentId: true, locationId: true },
    }),
  ]);

  const direct = new Map(units.map((unit) => [unit.id, emptyMembers()]));
  for (const asset of assets) {
    const status = asset.deviceInstance?.socLink?.agentStatus?.toLowerCase();
    for (const unitId of [asset.orgUnitId, asset.locationId]) {
      const members = unitId ? direct.get(unitId) : undefined;
      if (!members) continue;
      members.assets.add(asset.id);
      if (!asset.deviceInstanceId || !status) continue;
      if (status === "active") members.active.add(asset.deviceInstanceId);
      else if (OFFLINE_AGENT_STATUSES.has(status)) members.offline.add(asset.deviceInstanceId);
    }
  }
  for (const person of people) {
    for (const unitId of [person.departmentId, person.locationId]) {
      if (unitId) direct.get(unitId)?.people.add(person.id);
    }
  }

  // Sets keep a record from being counted twice when it sits in two units of one subtree.
  const parentOf = new Map(units.map((unit) => [unit.id, unit.parentId]));
  const rolled = new Map(units.map((unit) => [unit.id, emptyMembers()]));
  for (const unit of units) {
    const own = direct.get(unit.id)!;
    const seen = new Set<string>();
    let current: string | null = unit.id;
    while (current && !seen.has(current)) {
      seen.add(current);
      const target = rolled.get(current);
      if (!target) break;
      for (const key of ["assets", "people", "active", "offline"] as const) {
        for (const id of own[key]) target[key].add(id);
      }
      current = parentOf.get(current) ?? null;
    }
  }

  const items = units.map((unit) => ({
    ...unit,
    ...toCounts(direct.get(unit.id)!),
    subtree: toCounts(rolled.get(unit.id)!),
  }));
  const nodes = new Map<string, OrgTreeNode>(items.map((item) => [item.id, { ...item, children: [] }]));
  const tree: OrgTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else tree.push(node);
  }
  return { items, tree };
}

export async function getOrganizationUnit(id: string): Promise<EnrichedOrgUnit> {
  const unit = (await listOrganizationUnits()).items.find((item) => item.id === id);
  if (!unit) throw new AppError("ORG_UNIT_NOT_FOUND", "Organization unit was not found.", 404);
  return unit;
}

/** Rejects a parent that is the unit itself or one of its descendants. */
export function assertValidParent(
  unitId: string | null,
  parentId: string,
  units: ReadonlyArray<{ id: string; parentId: string | null }>,
): void {
  const parentOf = new Map(units.map((unit) => [unit.id, unit.parentId]));
  if (!parentOf.has(parentId)) throw new AppError("PARENT_NOT_FOUND", "Parent unit was not found.", 404);
  if (parentId === unitId) {
    throw new AppError("ORG_SELF_PARENT", "A unit cannot be its own parent.", 400);
  }
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current) {
    if (current === unitId || seen.has(current)) {
      throw new AppError("ORG_CYCLE", "This parent would create a cycle in the organization tree.", 409);
    }
    seen.add(current);
    current = parentOf.get(current) ?? null;
  }
}

async function checkParent(tx: Prisma.TransactionClient, unitId: string | null, parentId: string) {
  const units = await tx.organizationUnit.findMany({ select: { id: true, parentId: true } });
  assertValidParent(unitId, parentId, units);
}

async function countReferences(tx: Prisma.TransactionClient, id: string) {
  const [children, people, assets, contracts] = await Promise.all([
    tx.organizationUnit.count({ where: { parentId: id } }),
    tx.person.count({ where: { OR: [{ departmentId: id }, { locationId: id }] } }),
    tx.assetProfile.count({ where: { OR: [{ orgUnitId: id }, { locationId: id }] } }),
    tx.contract.count({ where: { orgUnitId: id } }),
  ]);
  return { children, people, assets, contracts };
}

export async function createOrganizationUnit(input: unknown, actor: ItamActor) {
  const data = parseInput(createOrgSchema, input);
  return runMutation(async (tx) => {
    if (data.parentId) await checkParent(tx, null, data.parentId);
    const created = await tx.organizationUnit.create({ data });
    await writeAudit(tx, actor, "ORG_UNIT_CREATE", "OrganizationUnit", created.id, undefined, created);
    return created;
  });
}

export async function updateOrganizationUnit(id: string, input: unknown, actor: ItamActor) {
  const data = parseInput(updateOrgSchema, input);
  return runMutation(async (tx) => {
    const before = await tx.organizationUnit.findUnique({ where: { id } });
    if (!before) throw new AppError("ORG_UNIT_NOT_FOUND", "Organization unit was not found.", 404);
    if (data.parentId) await checkParent(tx, id, data.parentId);
    if (data.kind && data.kind !== before.kind) {
      const refs = await countReferences(tx, id);
      if (refs.people || refs.assets) {
        throw new AppError("ORG_KIND_IN_USE", "The kind cannot change while people or assets reference this unit.", 409);
      }
    }
    const updated = await tx.organizationUnit.update({ where: { id }, data });
    await writeAudit(tx, actor, "ORG_UNIT_UPDATE", "OrganizationUnit", id, before, updated);
    return updated;
  });
}

/** Refuses to delete a referenced unit unless `detach` explicitly clears the references. */
export async function deleteOrganizationUnit(id: string, actor: ItamActor, options: { detach?: boolean } = {}) {
  return runMutation(async (tx) => {
    const before = await tx.organizationUnit.findUnique({ where: { id } });
    if (!before) throw new AppError("ORG_UNIT_NOT_FOUND", "Organization unit was not found.", 404);
    const refs = await countReferences(tx, id);
    if (Object.values(refs).some((count) => count > 0)) {
      if (!options.detach) {
        throw new AppError(
          "ORG_UNIT_IN_USE",
          `Unit is still referenced by ${refs.children} child units, ${refs.people} people, ` +
            `${refs.assets} assets and ${refs.contracts} contracts. Retry with detach=true to clear them.`,
          409,
        );
      }
      await tx.organizationUnit.updateMany({ where: { parentId: id }, data: { parentId: null } });
      await tx.person.updateMany({ where: { departmentId: id }, data: { departmentId: null } });
      await tx.person.updateMany({ where: { locationId: id }, data: { locationId: null } });
      await tx.assetProfile.updateMany({ where: { orgUnitId: id }, data: { orgUnitId: null } });
      await tx.assetProfile.updateMany({ where: { locationId: id }, data: { locationId: null } });
      await tx.contract.updateMany({ where: { orgUnitId: id }, data: { orgUnitId: null } });
    }
    await tx.organizationUnit.delete({ where: { id } });
    await writeAudit(tx, actor, "ORG_UNIT_DELETE", "OrganizationUnit", id, { ...before, detached: refs });
    return { id };
  });
}

/** Ensures referenced units exist and have the kind their relation implies. */
export async function assertOrgUnitRefs(
  tx: Prisma.TransactionClient,
  refs: { departmentId?: string | null; locationId?: string | null; orgUnitId?: string | null },
): Promise<void> {
  const rules = [
    { field: "departmentId", id: refs.departmentId, kinds: ["DEPARTMENT"] },
    { field: "locationId", id: refs.locationId, kinds: ["LOCATION"] },
    { field: "orgUnitId", id: refs.orgUnitId, kinds: ["ORGANIZATION", "DEPARTMENT"] },
  ];
  for (const { field, id, kinds } of rules) {
    if (!id) continue;
    const unit = await tx.organizationUnit.findUnique({ where: { id }, select: { kind: true } });
    if (!unit) throw new AppError("ORG_UNIT_NOT_FOUND", `${field}: organization unit was not found.`, 404);
    if (!kinds.includes(unit.kind)) {
      throw new AppError("ORG_UNIT_KIND_MISMATCH", `${field} must reference a ${kinds.join(" or ")} unit.`, 400);
    }
  }
}
