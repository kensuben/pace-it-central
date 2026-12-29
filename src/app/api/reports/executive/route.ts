import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiError, apiSuccess } from "@/server/http/apiResponse";
import {
  buildExecutiveReport,
  executiveReportToCsv,
} from "@/server/reports/executiveReportService";

export const dynamic = "force-dynamic";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");
const formatSchema = z.enum(["json", "csv"]).default("json");

export async function GET(request: Request) {
  try {
    await requireAuth(request);
    const { searchParams } = new URL(request.url);
    const periodParsed = periodSchema.safeParse(searchParams.get("period") ?? undefined);
    const formatParsed = formatSchema.safeParse(searchParams.get("format") ?? undefined);
    if (!periodParsed.success || !formatParsed.success) {
      throw new AppError("INVALID_REQUEST", "Invalid period or format parameter.", 400);
    }

    const report = await buildExecutiveReport(periodParsed.data);
    if (formatParsed.data === "csv") {
      const date = report.generatedAt.slice(0, 10);
      return new NextResponse(`\ufeff${executiveReportToCsv(report)}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="pace-executive-report-${report.period}-${date}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return apiSuccess(report);
  } catch (error) {
    return apiError(error);
  }
}
