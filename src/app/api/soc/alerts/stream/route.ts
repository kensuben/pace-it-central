import { requireAuth } from "@/server/auth";
import { AppError } from "@/server/errors";
import { AlertDedupe, getCachedRecentAlerts } from "@/server/soc/alertStreamService";
import { IndexerError } from "@/server/soc/indexerClient";

import { handle } from "../../system/_shared";

export const dynamic = "force-dynamic";

const POLL_MS = 5000;
const MAX_STREAMS = 50;
const AUTH_RECHECK_MS = 60_000;
let activeStreams = 0;

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    if (activeStreams >= MAX_STREAMS) throw new AppError("TOO_MANY_STREAMS", "Too many live alert streams.", 429);
    activeStreams++;

    const encoder = new TextEncoder();
    const dedupe = new AlertDedupe();
    let cleanedUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let close: () => void = () => undefined;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      activeStreams--;
      clearTimeout(timer);
      request.signal.removeEventListener("abort", cleanup);
      close();
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        close = () => {
          try {
            controller.close();
          } catch {
            // Already closed or cancelled by the client.
          }
        };
        const emit = (chunk: string) => {
          if (!cleanedUp) controller.enqueue(encoder.encode(chunk));
        };
        const send = (event: string, data: unknown) => emit(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        let authCheckedAt = Date.now();

        const poll = async () => {
          try {
            if (Date.now() - authCheckedAt > AUTH_RECHECK_MS) {
              await requireAuth(request); // Stop streaming once the session is revoked or expires.
              authCheckedAt = Date.now();
            }
            const { alerts, total } = await getCachedRecentAlerts();
            const fresh = dedupe.filterNew(alerts);
            if (fresh.length) send("alerts", { alerts: fresh, total });
            else emit(": heartbeat\n\n");
          } catch (error) {
            if (error instanceof AppError) return cleanup();
            // Clients keep their last good data; only the status changes.
            send("status", {
              available: false,
              message: error instanceof IndexerError ? error.message : "Alert polling failed.",
            });
          }
          if (!cleanedUp) timer = setTimeout(poll, POLL_MS);
        };

        request.signal.addEventListener("abort", cleanup);
        if (request.signal.aborted) return cleanup();
        void poll();
      },
      cancel: cleanup,
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });
}
