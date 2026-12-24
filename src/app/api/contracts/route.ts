import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import { createContract, createLicense, listContracts, listLicenses, parseInput, readJsonBody } from "@/server/itam";

/** `type` in the body selects what is created; the default is a contract. */
const postSchema = z.looseObject({ type: z.enum(["contract", "license"]).default("contract") });

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const [contracts, licenses] = await Promise.all([listContracts(), listLicenses()]);
    return apiSuccess({ contracts, licenses });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const { type, ...body } = parseInput(postSchema, await readJsonBody(request));
    return apiCreated(type === "license" ? await createLicense(body, actor) : await createContract(body, actor));
  } catch (error) {
    return apiError(error);
  }
}
