import { LlmError, testLlmConnection } from "@/server/ai/llmProvider";
import { requireRole } from "@/server/auth";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";

const limiter = createRateLimiter(10, 60_000);

export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN"], request);
    if (!limiter.hit(user.id)) {
      throw new AppError("RATE_LIMITED", "Too many LLM test requests. Try again shortly.", 429);
    }
    const result = await testLlmConnection();
    await getPrismaClient().auditLog.create({
      data: {
        actorId: user.username,
        actorUserId: user.id,
        action: "SOC_LLM_TEST",
        entityType: "IntegrationConfig",
        entityId: "llm",
        afterJson: {
          ok: result.ok,
          provider: result.provider,
          model: result.model,
          latencyMs: result.latencyMs,
        },
      },
    });
    return apiSuccess(result);
  } catch (error) {
    if (error instanceof LlmError) {
      const status = error.code === "LLM_NOT_CONFIGURED" ? 503 : 502;
      return apiError(new AppError(error.code, error.message, status));
    }
    return apiError(error);
  }
}
