import net from "node:net";

import { z } from "zod";

import { isPrivateIpv4 } from "@/lib/security";
import { requireRole } from "@/server/auth";
import { apiSuccess } from "@/server/http/apiResponse";

import { handle, parseQuery } from "../../system/_shared";

const schema = z.object({
  host: z.string().refine(isPrivateIpv4, "Only literal private IPv4 addresses are allowed."),
  port: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535)),
});

function isPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const finish = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(2000);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

export function GET(request: Request) {
  return handle(async () => {
    await requireRole(["SOC_ANALYST", "IT_ENGINEER"], request);
    const { host, port } = parseQuery(request, schema);
    return apiSuccess({ host, port, open: await isPortOpen(host, port), timestamp: new Date().toISOString() });
  });
}
