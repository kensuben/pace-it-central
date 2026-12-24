import { z } from "zod";

import { requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiSuccess } from "@/server/http/apiResponse";
import { analyzeWebsite, WebAnalyzerError } from "@/server/soc/webAnalyzerService";

import { handle, parseBody } from "../../system/_shared";

const schema = z.object({
  url: z.string().trim().min(1).max(2048),
  scanType: z.enum(["basic", "deep"]).default("basic"),
});

export function POST(request: Request) {
  return handle(async () => {
    await requireRole(["SOC_ANALYST"], request);
    const { url, scanType } = await parseBody(request, schema);
    try {
      return apiSuccess({ report: await analyzeWebsite(url, scanType === "deep") });
    } catch (error) {
      if (!(error instanceof WebAnalyzerError)) throw error;
      throw new AppError(error.code, error.message, error.code === "BLOCKED_TARGET" ? 403 : 502);
    }
  });
}
