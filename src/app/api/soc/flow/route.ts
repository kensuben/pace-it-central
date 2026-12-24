import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import { parseInput } from "@/server/soc/caseService";
import { getVigilFlowStats } from "@/server/soc/vigilEngine";

const rangeSchema = z.enum(["today", "7d", "30d", "all"]).default("today");

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const range = parseInput(rangeSchema, new URL(request.url).searchParams.get("range") ?? undefined);
    return apiSuccess(await getVigilFlowStats(range));
  } catch (error) {
    return apiError(error);
  }
}
