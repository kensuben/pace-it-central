import { afterEach, describe, expect, it, vi } from "vitest";

import type { JiraConfig } from "@/server/itam/connectors/config";
import { JiraConnector, mapJiraStatus } from "@/server/itam/connectors/jiraConnector";

import { mockFetch, reply } from "./mockFetch";

const cloud: JiraConfig = {
  baseUrl: "https://pace.atlassian.net",
  isEnabled: true,
  deployment: "CLOUD",
  email: "bot@example.com",
  apiToken: "jira-secret",
  projectKey: "IT",
  issueType: "Task",
  workspaceId: "ws-1",
  objectSchemaId: "4",
  objectTypeId: "",
  aqlQuery: 'objectType = "Laptop"',
  syncIntervalMinutes: 60,
  autoPushTickets: false,
  syncDirection: "PULL",
};
const dataCenter: JiraConfig = { ...cloud, deployment: "DATA_CENTER", baseUrl: "http://10.0.0.5:8080" };
const ticket = { title: "Disk\nfull", description: "line", priority: "CRITICAL" } as const;
const attribute = (name: string, value: Record<string, unknown>) => ({
  objectTypeAttribute: { name },
  objectAttributeValues: [value],
});

afterEach(() => vi.unstubAllGlobals());

describe("JiraConnector", () => {
  it("uses Basic auth and API v3 for Cloud", async () => {
    const { calls } = mockFetch(() => ({ displayName: "Bot" }));
    await expect(new JiraConnector(cloud).testConnection()).resolves.toMatchObject({ ok: true });
    expect(calls[0].url).toBe("https://pace.atlassian.net/rest/api/3/myself");
    expect(calls[0].headers.Authorization).toBe(`Basic ${Buffer.from("bot@example.com:jira-secret").toString("base64")}`);
  });

  it("uses a Bearer PAT and API v2 for Data Center", async () => {
    const { calls } = mockFetch(() => ({ name: "bot" }));
    await new JiraConnector(dataCenter).testConnection();
    expect(calls[0].url).toBe("http://10.0.0.5:8080/rest/api/2/myself");
    expect(calls[0].headers.Authorization).toBe("Bearer jira-secret");
  });

  it("queries Assets by AQL and normalises attributes", async () => {
    const { calls } = mockFetch(() => ({
      isLast: true,
      values: [
        {
          id: "12",
          label: "LT-12",
          objectType: { name: "Laptop" },
          attributes: [
            attribute("Serial Number", { value: "SN12" }),
            attribute("Asset Tag", { value: "PACE-012" }),
            attribute("Owner", { displayValue: "An", user: { displayName: "An Nguyen", emailAddress: "AN@pace.edu.vn" } }),
            attribute("Warranty Expiry", { value: "2027-05-01", displayValue: "01/May/27" }),
          ],
        },
      ],
    }));
    const assets = await new JiraConnector(cloud).pullAssets();

    expect(calls[0].url).toContain("https://api.atlassian.com/jsm/assets/workspace/ws-1/v1/object/aql");
    expect(calls[0].body).toEqual({ qlQuery: 'objectSchemaId = 4 AND (objectType = "Laptop")' });
    expect(assets).toEqual([
      expect.objectContaining({
        externalId: "12", name: "LT-12", category: "Laptop", serialNumber: "SN12", assetTag: "PACE-012",
        ownerName: "An Nguyen", ownerEmail: "an@pace.edu.vn", warrantyExpiry: "2027-05-01",
      }),
    ]);
  });

  it("resolves Data Center attribute names from the type definitions", async () => {
    mockFetch(() => ({
      objectTypeAttributes: [{ id: 9, name: "Serial Number" }],
      objectEntries: [{ id: 3, label: "SRV", attributes: [{ objectTypeAttributeId: 9, objectAttributeValues: [{ value: "X" }] }] }],
    }));
    await expect(new JiraConnector(dataCenter).pullAssets()).resolves.toMatchObject([{ serialNumber: "X" }]);
  });

  it("explains unlicensed Assets and missing configuration", async () => {
    mockFetch(() => reply(403, { errorMessages: ["Forbidden"] }));
    await expect(new JiraConnector(cloud).pullAssets()).rejects.toThrow(/JSM Assets is unavailable/);
    await expect(new JiraConnector({ ...cloud, objectSchemaId: "", aqlQuery: "" }).pullAssets()).rejects.toThrow(/schema id or an AQL/);
    await expect(new JiraConnector(cloud).pushAsset({ externalId: "", name: "a", category: "b" })).rejects.toThrow(/not supported/);
  });

  it("creates an issue with mapped priority and an ADF description", async () => {
    const { calls } = mockFetch(() => ({ key: "IT-5" }));
    await expect(new JiraConnector(cloud).createTicket(ticket)).resolves.toEqual({
      externalId: "IT-5",
      url: "https://pace.atlassian.net/browse/IT-5",
    });
    expect(calls[0].body).toMatchObject({
      fields: {
        project: { key: "IT" }, issuetype: { name: "Task" }, summary: "Disk full",
        priority: { name: "Highest" }, description: { type: "doc" },
      },
    });
  });

  it("retries without priority when the project rejects it", async () => {
    const { calls } = mockFetch((call) =>
      (call.body as { fields: { priority?: unknown } }).fields.priority
        ? reply(400, { errors: { priority: "cannot be set" } })
        : { key: "IT-6" },
    );
    await expect(new JiraConnector(dataCenter).createTicket(ticket)).resolves.toMatchObject({ externalId: "IT-6" });
    expect(calls).toHaveLength(2);
    expect(calls[1].body).toMatchObject({ fields: { description: "line" } });
  });

  it("maps status categories", async () => {
    mockFetch(() => ({ fields: { status: { name: "In Progress", statusCategory: { key: "indeterminate" } } } }));
    await expect(new JiraConnector(cloud).getTicketStatus("IT-5")).resolves.toMatchObject({ status: "IN_PROGRESS" });
    expect(mapJiraStatus("new", "To Do")).toBe("OPEN");
    expect(mapJiraStatus("indeterminate", "Waiting for customer")).toBe("WAITING");
    expect(mapJiraStatus("done", "Done")).toBe("RESOLVED");
    expect(mapJiraStatus("done", "Closed")).toBe("CLOSED");
  });
});
