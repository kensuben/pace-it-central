import { z } from "zod";

import { isValidAgentId } from "@/lib/security";
import { AppError } from "@/server/errors";
import { apiCreated } from "@/server/http/apiResponse";
import { evaluateMetricSampleThresholds } from "@/server/soc/hostHealthAlertService";
import {
  recordAgentMetricSample,
  verifyMetricsIngestBearer,
} from "@/server/soc/metricsIngestService";

import { handle, parseBody } from "../../system/_shared";

const percentField = z
  .number()
  .finite()
  .min(0)
  .max(100)
  .transform((value) => Math.round(value * 10) / 10)
  .nullable()
  .optional();

const ingestSchema = z
  .object({
    agentId: z.string().trim().refine(isValidAgentId, "Invalid Wazuh agent ID."),
    agentName: z.string().trim().max(128).nullable().optional(),
    hostname: z.string().trim().max(255).nullable().optional(),
    cpu: percentField,
    memory: percentField,
    storage: percentField,
    timestamp: z.string().trim().max(64).optional(),
  })
  .refine(
    (data) => data.cpu != null || data.memory != null || data.storage != null,
    "At least one of cpu, memory, or storage must be provided.",
  );

function parseSampledAt(raw?: string): Date {
  if (!raw) return new Date();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return new Date();
  const now = Date.now();
  // Guard against badly skewed clocks (allow ±24h around server time).
  if (Math.abs(parsed.getTime() - now) > 24 * 60 * 60_000) return new Date();
  return parsed;
}

export function POST(request: Request) {
  return handle(async () => {
    if (!verifyMetricsIngestBearer(request.headers.get("authorization"))) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Invalid or missing metrics ingest bearer token.",
        401,
      );
    }

    const body = await parseBody(request, ingestSchema);
    const sampledAt = parseSampledAt(body.timestamp);
    const row = await recordAgentMetricSample({
      agentId: body.agentId,
      agentName: body.agentName ?? null,
      hostname: body.hostname ?? null,
      cpu: body.cpu ?? null,
      memory: body.memory ?? null,
      storage: body.storage ?? null,
      sampledAt,
    });

    void evaluateMetricSampleThresholds({
      agentId: body.agentId,
      agentName: body.agentName ?? null,
      hostname: body.hostname ?? null,
      cpu: body.cpu ?? null,
      memory: body.memory ?? null,
      storage: body.storage ?? null,
      sampledAt,
    }).catch(() => undefined);

    return apiCreated({
      recorded: true,
      agentId: row.agentId,
      sampledAt: row.sampledAt.toISOString(),
    });
  });
}
