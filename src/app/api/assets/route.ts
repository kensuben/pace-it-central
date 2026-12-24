import { requireAuth, requireRole } from "@/server/auth";
import { apiCreated, apiError, apiSuccess } from "@/server/http/apiResponse";
import { createAsset, exportAssetsCsv, getAssetSummary, listAssets, queryParams, readJsonBody } from "@/server/itam";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const { format, ...filters } = queryParams(request);
    if (format === "csv") {
      return new Response(await exportAssetsCsv(filters), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="assets-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const [{ items, ...page }, summary] = await Promise.all([listAssets(filters), getAssetSummary()]);
    return apiSuccess(items, { ...page, summary });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    return apiCreated(await createAsset(await readJsonBody(request), actor));
  } catch (error) {
    return apiError(error);
  }
}
