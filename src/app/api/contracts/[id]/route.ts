import { z } from "zod";

import { requireRole } from "@/server/auth";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import {
  deleteContract,
  deleteLicense,
  parseInput,
  queryParams,
  readJsonBody,
  updateContract,
  updateLicense,
} from "@/server/itam";

type Context = { params: Promise<{ id: string }> };

/** `?type=license` targets a software license; the default is a contract. */
const querySchema = z.object({ type: z.enum(["contract", "license"]).default("contract") });

export async function PATCH(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const { type } = parseInput(querySchema, queryParams(request));
    const update = type === "license" ? updateLicense : updateContract;
    return apiSuccess(await update((await params).id, await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const { type } = parseInput(querySchema, queryParams(request));
    const remove = type === "license" ? deleteLicense : deleteContract;
    return apiSuccess(await remove((await params).id, actor));
  } catch (error) {
    return apiError(error);
  }
}
