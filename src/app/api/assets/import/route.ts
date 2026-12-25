import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import {
  getAssetsImportTemplateCsv,
  importAssetsCsv,
  MAX_CSV_BYTES,
  readJsonBody,
} from "@/server/itam";

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    return new Response(getAssetsImportTemplateCsv(), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="assets-import-template.csv"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(["ADMIN", "IT_ENGINEER"], request);
    const contentType = request.headers.get("content-type") ?? "";

    let input: unknown;
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new AppError("CSV_FILE_REQUIRED", "Upload a CSV file in the 'file' field.", 400);
      }
      if (file.size > MAX_CSV_BYTES) {
        throw new AppError("CSV_TOO_LARGE", `CSV file exceeds the ${MAX_CSV_BYTES / (1024 * 1024)} MB limit.`, 413);
      }
      const modeRaw = form.get("mode");
      input = {
        csv: await file.text(),
        mode: typeof modeRaw === "string" && modeRaw ? modeRaw : undefined,
        dryRun: form.get("dryRun") === "true",
        skipInvalid: form.get("skipInvalid") === "true",
        strictRefs: form.get("strictRefs") === "true",
        autoCreateUnits: form.get("autoCreateUnits") === "true",
        filename: file.name,
      };
    } else {
      input = await readJsonBody(request);
    }

    const result = await importAssetsCsv(input, actor);
    return apiSuccess(result);
  } catch (error) {
    return apiError(error);
  }
}
