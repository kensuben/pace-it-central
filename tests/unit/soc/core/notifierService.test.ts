import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildAlertEmail } from "@/server/soc/emailService";
import { notifyAlert, resetNotifierCooldowns } from "@/server/soc/notifierService";

const store = vi.hoisted(() => ({ config: {} as Record<string, unknown> }));
vi.mock("@/server/db/client", () => ({
  getPrismaClient: () => ({
    integrationConfig: { findUnique: async () => ({ configJson: store.config, secretsEnc: null }) },
  }),
}));

const fetchMock = vi.fn(async () => new Response("ok"));
const alert = { ruleId: "5710", ruleDescription: "Failed login", level: 10, agentName: "web01", srcIp: "203.0.113.9" };

beforeEach(() => {
  store.config = { slackEnabled: true, webhookUrl: "https://hooks.slack.com/services/x" };
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  resetNotifierCooldowns();
});
afterEach(() => vi.unstubAllGlobals());

const webhookStatus = async (input = alert) =>
  (await notifyAlert(input)).results.find((r) => r.channel === "webhook")?.status;

describe("notifier", () => {
  it("applies a cooldown per channel, rule and target", async () => {
    expect(await webhookStatus()).toBe("sent");
    expect(await webhookStatus()).toBe("cooldown");
    expect(await webhookStatus({ ...alert, agentName: "web02" })).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("releases the cooldown when delivery fails", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 500 }));
    expect(await webhookStatus()).toBe("failed");
    expect(await webhookStatus()).toBe("sent");
  });

  it("suppresses whitelisted addresses", async () => {
    store.config.ipWhitelist = ["203.0.113.9"];
    expect(await notifyAlert(alert)).toEqual({ suppressed: true, results: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["http://127.0.0.1/hook", "http://169.254.169.254/", "http://10.0.0.5/x", "http://[::1]/"])(
    "blocks the SSRF webhook target %s",
    async (webhookUrl) => {
      store.config.webhookUrl = webhookUrl;
      expect(await webhookStatus()).toBe("blocked");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("escapes every field in the email HTML", () => {
    const x = "<img src=x>";
    const { html } = buildAlertEmail({
      ruleId: x,
      ruleDescription: x,
      level: 3,
      agentName: x,
      agentIp: x,
      srcIp: x,
      timestamp: x,
    });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x&gt;");
  });
});
