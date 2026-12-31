import { z } from "zod";

import { compactLogs, evidenceBudget } from "@/server/ai/evidence";
import { generateJsonWithLlm, getLlmConfig, LlmError, wrapUntrusted } from "@/server/ai/llmProvider";
import { analysisSchema } from "@/server/ai/types";
import { requireRole } from "@/server/auth";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { parseInput } from "@/server/soc/caseService";

const bodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("logs"), logs: z.array(z.unknown()).min(1).max(50) }),
  z.object({ type: z.literal("alert"), data: z.record(z.string(), z.unknown()) }),
]);
const limiter = createRateLimiter(20, 60_000);

function truncate(value: unknown, max: number): string {
  return (typeof value === "string" ? value : (JSON.stringify(value) ?? "")).slice(0, max);
}

export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST"], request);
    if (!limiter.hit(user.id)) throw new AppError("RATE_LIMITED", "Too many AI requests. Try again shortly.", 429);
    const body = parseInput(bodySchema, await request.json().catch(() => null));

    const config = await getLlmConfig();
    const budget = evidenceBudget(config?.provider);
    const compacted = body.type === "logs" ? compactLogs(body.logs, budget) : null;
    const evidence = compacted?.logs ?? (body.type === "alert" ? truncate(body.data, Math.min(8000, budget)) : "");
    const prompt = [
      `Analyse the following security ${body.type === "logs" ? "log entries" : "alert"}.`,
      'Reply with JSON: {"summary":"...","riskLevel":"LOW|MEDIUM|HIGH|CRITICAL","riskScore":0-100,',
      '"threats":[{"name":"...","mitreId":"T1110 or null","description":"..."}],"insights":["..."],"recommendations":["..."]}',
      wrapUntrusted(evidence),
    ].join("\n");
    const { data, provider, model } = await generateJsonWithLlm(prompt, analysisSchema, { config });

    await getPrismaClient().auditLog.create({
      data: {
        actorId: user.username,
        actorUserId: user.id,
        action: "SOC_AI_ANALYSIS",
        entityType: "AiAnalysis",
        entityId: body.type,
        afterJson: { provider, model },
      },
    });
    return apiSuccess(data, { available: true, provider, model, ...(compacted && { evidence: compacted.stats }) });
  } catch (error) {
    if (error instanceof LlmError) {
      const status = error.code === "LLM_NOT_CONFIGURED" ? 503 : 502;
      return apiError(new AppError(error.code, error.message, status));
    }
    return apiError(error);
  }
}
