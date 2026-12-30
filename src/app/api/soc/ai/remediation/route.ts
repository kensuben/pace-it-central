import { LlmError } from "@/server/ai/llmProvider";
import { remediationRequestSchema, suggestRemediation } from "@/server/ai/remediationAdvisor";
import { requireRole } from "@/server/auth";
import { createRateLimiter } from "@/server/auth/rateLimit";
import { getPrismaClient } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { parseInput } from "@/server/soc/caseService";
import { lookupCisaKev } from "@/server/soc/ctiEnrichmentService";

// A local model answers one request at a time, so this is stricter than the analysis endpoint.
const limiter = createRateLimiter(6, 60_000);
const MAX_KEV_LOOKUPS = 5;

/** `complete` is false when the KEV feed could not be read: silence must not look like "not exploited". */
async function checkKev(cves: string[]) {
  const checked = cves.slice(0, MAX_KEV_LOOKUPS);
  const results = await Promise.all(checked.map((cve) => lookupCisaKev(cve).catch(() => null)));
  return {
    kevCves: checked.filter((_, index) => results[index] === true),
    kevComplete: checked.length === cves.length && !results.includes(null),
  };
}

/** Suggestions only: nothing here changes a host, a case or an alert. */
export async function POST(request: Request) {
  try {
    const user = await requireRole(["ADMIN", "SOC_ANALYST", "IT_ENGINEER"], request);
    if (!limiter.hit(user.id)) throw new AppError("RATE_LIMITED", "Too many AI requests. Try again shortly.", 429);
    const body = parseInput(remediationRequestSchema, await request.json().catch(() => null));
    const kev = body.type === "vulnerability" ? await checkKev(body.cves) : { kevCves: [], kevComplete: true };
    const { advice, provider, model } = await suggestRemediation(body, kev.kevCves);

    await getPrismaClient().auditLog.create({
      data: {
        actorId: user.username,
        actorUserId: user.id,
        action: "SOC_AI_REMEDIATION",
        entityType: "AiRemediation",
        entityId: body.type,
        afterJson: { provider, model, playbooks: advice.playbooks, grounded: advice.grounded },
      },
    });
    return apiSuccess({ ...advice, ...kev }, { provider, model });
  } catch (error) {
    if (error instanceof LlmError) {
      return apiError(new AppError(error.code, error.message, error.code === "LLM_NOT_CONFIGURED" ? 503 : 502));
    }
    return apiError(error);
  }
}
