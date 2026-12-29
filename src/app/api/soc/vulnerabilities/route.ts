import { z } from "zod";

import { requireAuth } from "@/server/auth";
import { getVulnerabilities, VULN_SEVERITIES } from "@/server/soc/vulnerabilityService";

import { agentIdSchema, handle, parseQuery, upstream } from "../system/_shared";

const schema = z
  .object({
    severity: z.enum(VULN_SEVERITIES).optional(),
    agentId: agentIdSchema.optional(),
    search: z.string().max(200).optional(),
    view: z.enum(["grouped", "raw"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(50),
  })
  .refine((v) => v.page * v.limit <= 10_000, "page exceeds the result window.");

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const query = parseQuery(request, schema);
    return upstream({ total: 0, stats: {}, items: [] }, () => getVulnerabilities(query));
  });
}
