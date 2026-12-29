import { NextResponse } from "next/server";

import { requireAuth } from "@/server/auth";
import { apiError } from "@/server/http/apiResponse";
import { openBuildingModelAsset } from "@/server/services/buildingModel3dService";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ buildingId: string; modelId: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    await requireAuth(request);
    const { buildingId, modelId } = await params;
    const { name, stream } = await openBuildingModelAsset(buildingId, modelId);

    const webStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            controller.enqueue(chunk);
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    const safeName = name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "building";
    return new NextResponse(webStream, {
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Disposition": `inline; filename="${safeName}.glb"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
