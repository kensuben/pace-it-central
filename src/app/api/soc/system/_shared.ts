import { z, ZodError } from "zod";

import { isValidAgentId } from "@/lib/security";
import { IndexerError } from "@/server/soc/indexerClient";
import { WazuhError } from "@/server/soc/wazuhClient";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import type { SessionUser } from "@/server/auth";

export const agentIdSchema = z.string().refine(isValidAgentId, "Invalid agent ID.");
export const groupIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{1,64}$/, "Group name may only contain letters, numbers, dots, underscores, or hyphens.")
  .refine((value) => value !== "." && value !== "..", "Invalid group name.");
export const TIME_RANGES = ["15m", "1h", "6h", "12h", "24h", "7d", "30d"] as const;
export const timeRangeSchema = z.enum(TIME_RANGES).default("24h");

export function parseQuery<T extends z.ZodType>(request: Request, schema: T): z.output<T> {
  const params = [...new URL(request.url).searchParams].filter(([, value]) => value !== "");
  return schema.parse(Object.fromEntries(params));
}

export async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError("INVALID_JSON", "The request body must be valid JSON.", 400);
  }
  return schema.parse(body);
}

function mapError(error: unknown): unknown {
  if (error instanceof ZodError) {
    const message = error.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ");
    return new AppError("VALIDATION_ERROR", message, 400);
  }
  if (error instanceof WazuhError) return new AppError(`WAZUH_${error.code}`, error.message, error.status);
  if (error instanceof IndexerError) return new AppError(`INDEXER_${error.code}`, error.message, 502);
  return error;
}

export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    return apiError(mapError(error));
  }
}

/** Read endpoints report an unconfigured or unreachable integration instead of failing. */
export async function upstream(empty: object, load: () => Promise<object>): Promise<Response> {
  try {
    return apiSuccess({ available: true, ...(await load()) });
  } catch (error) {
    if (error instanceof WazuhError || error instanceof IndexerError) {
      return apiSuccess({ available: false, code: error.code, message: error.message, ...empty });
    }
    throw error;
  }
}

export async function audit(
  user: SessionUser,
  action: string,
  entityType: string,
  entityId: string,
  change: { before?: unknown; after?: unknown } = {},
): Promise<void> {
  const json = (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  await getPrismaClient().auditLog.create({
    data: {
      actorId: user.id,
      actorUserId: user.id,
      action,
      entityType,
      entityId,
      beforeJson: json(change.before),
      afterJson: json(change.after),
    },
  });
}
