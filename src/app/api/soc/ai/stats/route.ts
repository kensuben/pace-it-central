import { aggregateAiStats } from "@/server/ai/aiStats";
import { requireRole } from "@/server/auth";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

const DEFAULT_DAYS = 7;
const MAX_DAYS = 90;
const MAX_ROWS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseDays(raw: string | null): number {
  if (raw === null) return DEFAULT_DAYS;
  if (!/^\d+$/.test(raw)) {
    throw new AppError("VALIDATION_ERROR", "days must be an integer between 1 and 90.", 400);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_DAYS) {
    throw new AppError("VALIDATION_ERROR", "days must be an integer between 1 and 90.", 400);
  }
  return value;
}

export async function GET(request: Request) {
  try {
    await requireRole(["ADMIN", "SOC_ANALYST"], request);
    const url = new URL(request.url);
    const days = parseDays(url.searchParams.get("days"));
    const since = new Date(Date.now() - days * DAY_MS);

    const rows = await getPrismaClient().auditLog.findMany({
      where: {
        action: { in: ["SOC_AI_ANALYSIS", "SOC_AI_REMEDIATION"] },
        entityType: { in: ["AiAnalysis", "AiRemediation"] },
        timestamp: { gte: since },
      },
      orderBy: { timestamp: "desc" },
      take: MAX_ROWS + 1,
      select: { entityType: true, timestamp: true, afterJson: true },
    });
    const truncated = rows.length > MAX_ROWS;
    const sample = truncated ? rows.slice(0, MAX_ROWS) : rows;

    return apiSuccess(aggregateAiStats(sample), {
      days,
      truncated,
      sampleLimit: MAX_ROWS,
    });
  } catch (error) {
    return apiError(error);
  }
}
