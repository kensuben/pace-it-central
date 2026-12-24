import { afterEach, describe, expect, it, vi } from "vitest";

import type { GlpiConfig } from "@/server/itam/connectors/config";
import { GlpiConnector } from "@/server/itam/connectors/glpiConnector";

import { type Call, mockFetch, reply } from "./mockFetch";

const config: GlpiConfig = {
  baseUrl: "https://glpi.example.com/apirest.php",
  isEnabled: true,
  appToken: "app-secret",
  userToken: "user-secret",
  syncIntervalMinutes: 60,
  autoPushTickets: false,
  syncDirection: "PULL",
};
const path = (call: Call) => new URL(call.url).pathname.replace("/apirest.php", "");
const paths = (calls: Call[]) => calls.map(path);

function glpi(routes: (call: Call) => unknown) {
  return mockFetch((call) => {
    if (path(call) === "/initSession") return { session_token: "session-1" };
    if (path(call) === "/killSession") return {};
    return routes(call);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("GlpiConnector", () => {
  it("authenticates, tests the connection and closes the session", async () => {
    const { calls, fetchMock } = glpi(() => ({ myprofiles: [{ name: "Super-Admin" }] }));
    const result = await new GlpiConnector(config).testConnection();

    expect(result).toMatchObject({ ok: true, details: { profiles: ["Super-Admin"] } });
    expect(paths(calls)).toEqual(["/initSession", "/getMyProfiles", "/killSession"]);
    expect(calls[0].headers).toMatchObject({ "App-Token": "app-secret", Authorization: "user_token user-secret" });
    expect(calls[1].headers["Session-Token"]).toBe("session-1");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual", signal: expect.any(AbortSignal) });
  });

  it("kills the session when a request fails and redacts secrets", async () => {
    const { calls } = glpi(() => reply(500, ["ERROR", "boom user-secret session-1"]));
    const result = await new GlpiConnector(config).testConnection();

    expect(result.ok).toBe(false);
    expect(result.message).toContain("boom");
    expect(result.message).not.toMatch(/user-secret|session-1/);
    expect(paths(calls).at(-1)).toBe("/killSession");
  });

  it("does not follow redirects", async () => {
    mockFetch(() => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } }));
    await expect(new GlpiConnector(config).testConnection()).resolves.toMatchObject({ ok: false });
  });

  it("normalises computers and network equipment", async () => {
    glpi((call) => {
      switch (path(call)) {
        case "/Infocom":
          return [{ itemtype: "Computer", items_id: 7, buy_date: "2025-01-31", warranty_date: null, warranty_duration: 13 }];
        case "/Computer":
          return [
            {
              id: 7, name: "PC-07", otherserial: "PACE-007", serial: "SN7", manufacturers_id: "Dell",
              computermodels_id: "OptiPlex", states_id: 0, users_id: "nva", locations_id: "HQ &#38; Lab",
              groups_id: ["IT"], is_deleted: 0, links: [{ rel: "User", href: "https://glpi.example.com/apirest.php/User/3" }],
            },
            { id: 8, name: "Trashed", is_deleted: 1 },
          ];
        case "/NetworkEquipment":
          return [{ id: 7, name: "SW-07", users_id: 0, serial: "&nbsp;" }];
        case "/User/3":
          return { name: "nva", firstname: "An", realname: "Nguyen" };
        case "/User/3/UserEmail":
          return [{ email: "An@Pace.edu.vn", is_default: 1 }];
        default:
          return reply(404);
      }
    });
    const [computer, network, ...rest] = await new GlpiConnector(config).pullAssets();

    expect(rest).toEqual([]);
    expect(computer).toMatchObject({
      externalId: "Computer:7", assetTag: "PACE-007", category: "Computer", serialNumber: "SN7",
      manufacturer: "Dell", modelName: "OptiPlex", ownerEmail: "an@pace.edu.vn", ownerName: "An Nguyen",
      locationName: "HQ & Lab", departmentName: "IT", purchaseDate: "2025-01-31", warrantyExpiry: "2026-02-28",
    });
    expect(computer.status).toBeUndefined();
    expect(network).toMatchObject({ externalId: "NetworkEquipment:7", category: "Network Equipment" });
    expect(network.serialNumber).toBeUndefined();
    expect(network.ownerName).toBeUndefined();
  });

  it.each([["LOW", 2], ["MEDIUM", 3], ["HIGH", 4], ["CRITICAL", 5]] as const)(
    "maps %s priority to %i and escapes the content",
    async (priority, expected) => {
      const { calls } = glpi(() => ({ id: 41 }));
      const created = await new GlpiConnector(config).createTicket({ title: "T", description: "<b>\nx", priority });

      expect(created).toEqual({ externalId: "41", url: "https://glpi.example.com/front/ticket.form.php?id=41" });
      expect(calls[1].body).toEqual({
        input: { name: "T", content: "&lt;b&gt;<br>x", priority: expected, urgency: expected },
      });
    },
  );

  it.each([[1, "OPEN"], [2, "IN_PROGRESS"], [3, "IN_PROGRESS"], [4, "WAITING"], [5, "RESOLVED"], [6, "CLOSED"]])(
    "maps GLPI status %i to %s",
    async (code, status) => {
      glpi(() => ({ status: code }));
      await expect(new GlpiConnector(config).getTicketStatus("41")).resolves.toMatchObject({ status });
    },
  );

  it("returns null for a missing ticket", async () => {
    glpi(() => reply(404, ["ERROR_ITEM_NOT_FOUND", "Item not found"]));
    await expect(new GlpiConnector(config).getTicketStatus("99")).resolves.toBeNull();
  });
});
