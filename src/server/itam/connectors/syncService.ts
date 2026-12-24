import { createHash } from "node:crypto";

import { z } from "zod";

import type { AssetStatus, OrgUnitKind, Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { type ItamActor, parseInput, runMutation, writeAudit } from "@/server/itam/organizationService";
import { ticketTimestamps } from "@/server/itam/ticketService";

import { buildConnector } from "./index";
import { connectorSchema, loadConnectorConfig } from "./config";
import type { ConnectorSource, ExternalAssetRecord, ItamConnector, SyncDirection } from "./types";

/** A RUNNING row older than this belongs to a dead process. */
export const STALE_RUN_MS = 60 * 60 * 1000;
const PUSH_BATCH = 50;
const STATUS_BATCH = 500;
const MAX_ERROR_SAMPLES = 10;

const syncSchema = z.strictObject({
  connector: connectorSchema,
  direction: z.enum(["PULL", "PUSH", "BOTH"]),
  dryRun: z.boolean().default(false),
});

export interface SyncSummary {
  assetsCreated: number;
  assetsUpdated: number;
  assetsUnchanged: number;
  assetsSkipped: number;
  peopleCreated: number;
  peopleUpdated: number;
  unitsCreated: number;
  ticketsPushed: number;
  ticketStatusUpdates: number;
  errors: string[];
}

export interface SyncResult {
  runId: string | null;
  connector: ConnectorSource;
  direction: SyncDirection;
  dryRun: boolean;
  status: "SUCCEEDED" | "FAILED";
  pulledCount: number;
  pushedCount: number;
  errorCount: number;
  summary: SyncSummary;
  error: string | null;
}

export interface SyncOptions {
  actor?: ItamActor | null;
  /** Test seam; by default both come from the stored configuration. */
  connector?: ItamConnector;
  autoPushTickets?: boolean;
}

interface Context {
  source: ConnectorSource;
  dryRun: boolean;
  summary: SyncSummary;
  errorCount: number;
  units: Map<string, string>;
  people: Set<string>;
}

const message = (error: unknown) =>
  // Only messages written by this application are stored; driver errors stay in the server log.
  error instanceof AppError ? error.message : "Unexpected error (see server log).";

function recordError(context: Context, label: string, error: unknown) {
  if (!(error instanceof AppError)) console.error(`ITAM sync: ${label}`, error);
  context.errorCount += 1;
  if (context.summary.errors.length < MAX_ERROR_SAMPLES) context.summary.errors.push(`${label}: ${message(error)}`);
}

const clip = (value: string | undefined, max: number) => value?.trim().slice(0, max) || undefined;

export function mapAssetStatus(status: string | undefined): AssetStatus | undefined {
  const value = status?.toLowerCase() ?? "";
  const rules: [RegExp, AssetStatus][] = [
    [/lost|stolen|missing/, "LOST"],
    [/dispos|scrap/, "DISPOSED"],
    [/retire|decommission|obsolete/, "RETIRED"],
    [/mainten|repair|broken|faulty/, "MAINTENANCE"],
    [/stock|spare|storage|available/, "IN_STOCK"],
    [/in.?use|active|deployed|production|assigned|running/, "IN_USE"],
  ];
  // "Inactive" and "Not in use" must not count as in use.
  if (/inactive|not (in use|active)/.test(value)) return undefined;
  return rules.find(([pattern]) => pattern.test(value))?.[1];
}

/** Finds a unit by name, preferring one this connector created, and creates it when missing. */
async function resolveUnit(context: Context, kind: OrgUnitKind, rawName: string | undefined) {
  const name = clip(rawName, 200);
  if (!name) return undefined;
  const key = `${kind}:${name.toLowerCase()}`;
  const cached = context.units.get(key);
  if (cached) return cached;
  const prisma = getPrismaClient();
  const externalId = key.slice(0, 200);
  const found =
    (await prisma.organizationUnit.findFirst({ where: { kind, externalSource: context.source, externalId } })) ??
    (await prisma.organizationUnit.findFirst({ where: { kind, name: { equals: name, mode: "insensitive" } } }));
  let id = found?.id;
  if (!id) {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 10).toUpperCase();
    const code = `${context.source}-${kind.slice(0, 3)}-${hash}`;
    id = context.dryRun
      ? `dry-run:${key}`
      : (await prisma.organizationUnit.create({ data: { code, name, kind, externalSource: context.source, externalId } })).id;
    context.summary.unitsCreated += 1;
  }
  context.units.set(key, id);
  return id;
}

async function resolvePerson(context: Context, asset: ExternalAssetRecord, departmentId?: string, locationId?: string) {
  const email = z.email().max(254).safeParse(asset.ownerEmail?.trim().toLowerCase()).data;
  if (!email) return undefined;
  const prisma = getPrismaClient();
  const existing = await prisma.person.findUnique({ where: { email } });
  const fullName = clip(asset.ownerName, 200);
  if (!existing) {
    if (context.dryRun) {
      if (!context.people.has(email)) context.summary.peopleCreated += 1;
      context.people.add(email);
      return `dry-run:${email}`;
    }
    const created = await prisma.person.create({
      data: { email, fullName: fullName ?? email, departmentId, locationId, externalSource: context.source, externalId: email },
    });
    context.summary.peopleCreated += 1;
    return created.id;
  }
  // Native records are authoritative: only fill gaps. Records from this connector follow it.
  const data: Prisma.PersonUncheckedUpdateInput = {
    ...(departmentId && !existing.departmentId ? { departmentId } : {}),
    ...(locationId && !existing.locationId ? { locationId } : {}),
    ...(fullName && existing.externalSource === context.source && existing.fullName !== fullName ? { fullName } : {}),
  };
  if (Object.keys(data).length && !context.people.has(email)) {
    if (!context.dryRun) await prisma.person.update({ where: { id: existing.id }, data });
    context.summary.peopleUpdated += 1;
    context.people.add(email);
  }
  return existing.id;
}

const sameValue = (current: unknown, next: unknown) =>
  current instanceof Date && next instanceof Date ? current.getTime() === next.getTime() : current === next;

const toDate = (value: string | undefined) => {
  const date = value ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

async function upsertAsset(context: Context, asset: ExternalAssetRecord, pulledIds: Set<string>, handled: Set<string>) {
  const prisma = getPrismaClient();
  const { source, summary } = context;
  const externalId = asset.externalId;
  const assetTag = clip(asset.assetTag, 64);
  let existing = await prisma.assetProfile.findFirst({ where: { externalSource: source, externalId } });
  if (!existing) {
    const tag = assetTag ?? `${source}-${externalId}`.slice(0, 64);
    existing = await prisma.assetProfile.findUnique({ where: { assetTag: tag } });
    const claimedByAnother =
      existing?.externalSource === source && existing.externalId !== null && pulledIds.has(existing.externalId);
    if (claimedByAnother || handled.has(existing?.id ?? `tag:${tag}`)) {
      summary.assetsSkipped += 1;
      recordError(context, asset.name, new AppError("DUPLICATE_TAG", `asset tag ${tag} is used by another record.`, 409));
      return;
    }
  }

  const departmentId = await resolveUnit(context, "DEPARTMENT", asset.departmentName);
  const locationId = await resolveUnit(context, "LOCATION", asset.locationName);
  const ownerId = await resolvePerson(context, asset, departmentId, locationId);
  // `deviceInstanceId` is deliberately absent: the Digital Twin link belongs to IT Central.
  const enrichment = {
    serialNumber: clip(asset.serialNumber, 128),
    manufacturer: clip(asset.manufacturer, 128),
    modelName: clip(asset.modelName, 128),
    ownerId,
    orgUnitId: departmentId,
    locationId,
    purchaseDate: toDate(asset.purchaseDate),
    warrantyExpiry: toDate(asset.warrantyExpiry),
  };
  const identity = {
    name: clip(asset.name, 200) ?? externalId,
    category: clip(asset.category, 64) ?? "Asset",
    status: mapAssetStatus(asset.status),
  };

  if (!existing) {
    const tag = assetTag ?? `${source}-${externalId}`.slice(0, 64);
    handled.add(`tag:${tag}`);
    if (!context.dryRun) {
      await prisma.assetProfile.create({
        data: { ...identity, ...enrichment, assetTag: tag, externalSource: source, externalId, lastSyncedAt: new Date() },
      });
    }
    summary.assetsCreated += 1;
    return;
  }

  handled.add(existing.id);
  const linkedElsewhere = existing.externalSource !== "NATIVE" && existing.externalSource !== source;
  // A native asset matched by tag keeps its own name, category and status.
  const candidate: Record<string, unknown> = {
    ...enrichment,
    ...(existing.externalSource === source ? identity : {}),
    ...(linkedElsewhere ? {} : { externalSource: source, externalId }),
  };
  const current = existing as unknown as Record<string, unknown>;
  const changes = Object.fromEntries(
    Object.entries(candidate).filter(
      ([key, value]) =>
        value !== undefined &&
        !sameValue(current[key], value) &&
        // The other connector owns this asset: only fill blanks.
        !(linkedElsewhere && current[key] !== null),
    ),
  );
  const changed = Object.keys(changes).length > 0;
  summary[changed ? "assetsUpdated" : "assetsUnchanged"] += 1;
  if (!context.dryRun) {
    await prisma.assetProfile.update({ where: { id: existing.id }, data: { ...changes, lastSyncedAt: new Date() } });
  }
}

async function pull(context: Context, connector: ItamConnector): Promise<number> {
  const assets = await connector.pullAssets();
  const pulledIds = new Set(assets.map((asset) => asset.externalId));
  const handled = new Set<string>();
  for (const asset of assets) {
    try {
      await upsertAsset(context, asset, pulledIds, handled);
    } catch (error) {
      recordError(context, asset.name, error);
    }
  }
  return assets.length;
}

async function pushNewTickets(context: Context, connector: ItamConnector) {
  const prisma = getPrismaClient();
  const { source } = context;
  const tickets = await prisma.itTicket.findMany({
    where: {
      externalId: null,
      status: { notIn: ["RESOLVED", "CLOSED"] },
      OR: [{ externalSource: null }, { externalSource: source }],
    },
    orderBy: { createdAt: "asc" },
    take: PUSH_BATCH,
  });
  for (const ticket of tickets) {
    if (context.dryRun) {
      context.summary.ticketsPushed += 1;
      continue;
    }
    try {
      // Claim first so that the other connector cannot push the same ticket concurrently.
      const claim = await prisma.itTicket.updateMany({
        where: { id: ticket.id, externalId: null, OR: [{ externalSource: null }, { externalSource: source }] },
        data: { externalSource: source },
      });
      if (!claim.count) continue;
      let created;
      try {
        created = await connector.createTicket(ticket);
      } catch (error) {
        await prisma.itTicket.updateMany({ where: { id: ticket.id, externalId: null }, data: { externalSource: null } });
        throw error;
      }
      await prisma.itTicket.update({
        where: { id: ticket.id },
        data: { externalId: created.externalId, externalUrl: created.url ?? null },
      });
      context.summary.ticketsPushed += 1;
    } catch (error) {
      recordError(context, `Ticket #${ticket.ticketNumber}`, error);
    }
  }
}

const statusSchema = z.enum(["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED", "CLOSED"]);

/** The external system is authoritative for the status of linked tickets. */
async function syncTicketStatuses(context: Context, connector: ItamConnector) {
  const prisma = getPrismaClient();
  const tickets = await prisma.itTicket.findMany({
    where: { externalSource: context.source, externalId: { not: null }, status: { not: "CLOSED" } },
    orderBy: { updatedAt: "asc" },
    take: STATUS_BATCH,
  });
  for (const ticket of tickets) {
    try {
      const remote = await connector.getTicketStatus(ticket.externalId!);
      const status = statusSchema.safeParse(remote?.status).data;
      if (!status || status === ticket.status) continue;
      // Jira has no "waiting" category, so a generic in-progress must not erase a local WAITING.
      if (context.source === "JIRA" && status === "IN_PROGRESS" && ticket.status === "WAITING") continue;
      if (!context.dryRun) {
        await prisma.itTicket.update({
          where: { id: ticket.id },
          data: { status, ...ticketTimestamps(status, ticket) },
        });
      }
      context.summary.ticketStatusUpdates += 1;
    } catch (error) {
      recordError(context, `Ticket #${ticket.ticketNumber}`, error);
    }
  }
}

/** Creates the run row, refusing to overlap with a live run of the same connector. */
async function startRun(connector: ConnectorSource, direction: SyncDirection) {
  return runMutation(async (tx) => {
    const cutoff = new Date(Date.now() - STALE_RUN_MS);
    await tx.itamSyncRun.updateMany({
      where: { connector, status: "RUNNING", startedAt: { lt: cutoff } },
      data: { status: "FAILED", error: "Interrupted before completion.", finishedAt: new Date() },
    });
    if (await tx.itamSyncRun.findFirst({ where: { connector, status: "RUNNING" } })) {
      throw new AppError("SYNC_IN_PROGRESS", `A ${connector} sync is already running.`, 409);
    }
    return tx.itamSyncRun.create({ data: { connector, direction, status: "RUNNING" } });
  });
}

/** A dry run reads the external system and PostgreSQL but writes to neither. */
export async function runItamSync(input: unknown, options: SyncOptions = {}): Promise<SyncResult> {
  const { connector: source, direction, dryRun } = parseInput(syncSchema, input);
  let { connector, autoPushTickets } = options;
  if (!connector) {
    const config = await loadConnectorConfig(source);
    connector = buildConnector(source, config);
    autoPushTickets ??= config.autoPushTickets;
  }

  const run = dryRun ? null : await startRun(source, direction);
  const context: Context = {
    source,
    dryRun,
    errorCount: 0,
    units: new Map(),
    people: new Set(),
    summary: {
      assetsCreated: 0, assetsUpdated: 0, assetsUnchanged: 0, assetsSkipped: 0,
      peopleCreated: 0, peopleUpdated: 0, unitsCreated: 0,
      ticketsPushed: 0, ticketStatusUpdates: 0, errors: [],
    },
  };
  let pulledCount = 0;
  const failures: string[] = [];
  const phase = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof AppError)) console.error(`ITAM sync ${name} failed`, error);
      context.errorCount += 1;
      failures.push(`${name}: ${message(error)}`);
    }
  };
  // A failing pull (e.g. Assets not licensed) must not block ticket synchronisation.
  if (direction !== "PUSH") {
    await phase("Pull", async () => {
      pulledCount = await pull(context, connector);
    });
  }
  if (direction !== "PULL") {
    await phase("Push", async () => {
      await syncTicketStatuses(context, connector);
      if (autoPushTickets) await pushNewTickets(context, connector);
    });
  }

  const result: SyncResult = {
    runId: run?.id ?? null,
    connector: source,
    direction,
    dryRun,
    status: failures.length ? "FAILED" : "SUCCEEDED",
    pulledCount,
    pushedCount: dryRun ? 0 : context.summary.ticketsPushed,
    errorCount: context.errorCount,
    summary: context.summary,
    error: failures.join(" ") || null,
  };
  if (run) {
    await runMutation(async (tx) => {
      await tx.itamSyncRun.update({
        where: { id: run.id },
        data: {
          status: result.status,
          pulledCount,
          pushedCount: result.pushedCount,
          errorCount: result.errorCount,
          summaryJson: context.summary as unknown as Prisma.InputJsonValue,
          error: result.error,
          finishedAt: new Date(),
        },
      });
      if (options.actor) {
        await writeAudit(tx, options.actor, "ITAM_SYNC", "ItamSyncRun", run.id, undefined, result);
      } else {
        await tx.auditLog.create({
          data: { actorId: "itam-sync-worker", action: "ITAM_SYNC", entityType: "ItamSyncRun", entityId: run.id },
        });
      }
    });
  }
  return result;
}

export async function listSyncRuns(take = 15) {
  return getPrismaClient().itamSyncRun.findMany({ orderBy: { startedAt: "desc" }, take });
}
