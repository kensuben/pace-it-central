import { z } from "zod";

import { requireAuth, requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiCreated, apiSuccess } from "@/server/http/apiResponse";
import { listGroups, WazuhError, wazuhFetch, wazuhFetchText } from "@/server/soc/wazuhClient";

import { audit, groupIdSchema, handle, parseBody, parseQuery, upstream } from "../../system/_shared";

const DEFAULT_AGENT_CONF = `<agent_config>\n  <!-- Shared agent configuration for this group -->\n</agent_config>\n`;

const createGroupSchema = z.object({ groupId: groupIdSchema });
const updateConfigSchema = z.object({
  groupId: groupIdSchema,
  xml: z
    .string()
    .trim()
    .min(1, "Configuration XML cannot be empty.")
    .max(65_536, "Configuration XML exceeds 64 KB.")
    .refine(
      (value) => value.includes("<agent_config") && value.includes("</agent_config>"),
      "Wazuh group configuration must wrap settings inside <agent_config>...</agent_config>.",
    ),
});

export function GET(request: Request) {
  return handle(async () => {
    await requireAuth(request);
    const { groupId } = parseQuery(request, z.object({ groupId: groupIdSchema.optional() }));

    if (!groupId) {
      return upstream({ groups: [] }, async () => ({
        groups: await listGroups("limit=100"),
      }));
    }

    return upstream({ groupId, xml: DEFAULT_AGENT_CONF }, async () => {
      try {
        const xml = await wazuhFetchText(`/groups/${encodeURIComponent(groupId)}/files/agent.conf?raw=true`);
        return { groupId, xml: xml.trim() ? xml : DEFAULT_AGENT_CONF };
      } catch (error) {
        if (error instanceof WazuhError && error.status === 404) {
          return { groupId, xml: DEFAULT_AGENT_CONF };
        }
        throw error;
      }
    });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { groupId } = await parseBody(request, createGroupSchema);
    await wazuhFetch("/groups", { method: "POST", body: { group_id: groupId } });
    await audit(user, "soc.group.create", "WazuhGroup", groupId);
    return apiCreated({ groupId, created: true });
  });
}

export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { groupId, xml } = await parseBody(request, updateConfigSchema);
    await wazuhFetch(`/groups/${encodeURIComponent(groupId)}/configuration`, {
      method: "PUT",
      contentType: "application/xml",
      rawBody: xml,
    });
    await audit(user, "soc.group.config_update", "WazuhGroup", groupId, {
      after: { length: xml.length },
    });
    return apiSuccess({ groupId, updated: true });
  });
}

export function DELETE(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const { groupId } = parseQuery(request, z.object({ groupId: groupIdSchema }));
    if (groupId === "default") {
      throw new AppError("PROTECTED_GROUP", "The default Wazuh group cannot be deleted.", 400);
    }
    await wazuhFetch(`/groups?groups_list=${encodeURIComponent(groupId)}`, { method: "DELETE" });
    await audit(user, "soc.group.delete", "WazuhGroup", groupId);
    return apiSuccess({ groupId, deleted: true });
  });
}
