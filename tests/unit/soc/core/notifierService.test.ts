import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildAlertEmail, type AlertNotification } from "@/server/soc/emailService";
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

const webhookStatus = async (input: AlertNotification = alert) =>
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

  it("uses 24h remediationKey cooldown for vulnerabilities while allowing KEV escalation once", async () => {
    const vulnAlert = {
      ...alert,
      eventClass: "VULNERABILITY",
      remediationKey: "vuln:001:linux-kernel:6.8.0-163-generic",
      cveCount: 42,
      kevListed: false,
    };
    expect(await webhookStatus(vulnAlert)).toBe("sent");
    expect(await webhookStatus({ ...vulnAlert, ruleId: "99999", cveCount: 43 })).toBe("cooldown");
    expect(await webhookStatus({ ...vulnAlert, kevListed: true })).toBe("sent");
    expect(await webhookStatus({ ...vulnAlert, kevListed: true })).toBe("cooldown");

    const body = JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string);
    expect(body.text).toContain("[42 CVEs grouped]");
    expect(body.text).toContain("[CISA KEV]");

    const email = buildAlertEmail({ ...vulnAlert, kevListed: true });
    expect(email.html).toContain("Grouped CVEs");
    expect(email.html).toContain("42");
    expect(email.html).toContain("CISA KEV");
  });
});
