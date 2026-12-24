import type { TicketPriority, TicketStatus } from "@/generated/prisma/client";

import type { JiraConfig } from "./config";
import { assertServiceUrl, ConnectorError, list, record, requestJson, text } from "./http";
import type { ConnectionTestResult, ExternalAssetRecord, ExternalTicketInput, ItamConnector } from "./types";

const PAGE = 100;
const DEFAULT_LIMIT = 2000;
const CLOUD_ASSETS_URL = "https://api.atlassian.com/jsm/assets/workspace";

export const JIRA_PRIORITY: Record<TicketPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Highest",
};

/** Attribute names (lowercased, punctuation removed) recognised for each record field. */
const ATTRIBUTES = {
  assetTag: ["assettag", "inventorynumber", "tag"],
  serialNumber: ["serialnumber", "serial", "serialno"],
  manufacturer: ["manufacturer", "vendor", "make"],
  modelName: ["model", "modelname"],
  status: ["status", "state"],
  owner: ["owner", "user", "assignedto", "assignee"],
  locationName: ["location", "site"],
  departmentName: ["department"],
  purchaseDate: ["purchasedate", "acquisitiondate"],
  warrantyExpiry: ["warrantyexpiry", "warrantyexpiration", "warrantyexpirydate", "warrantyexpirationdate", "warrantyenddate"],
} as const;

const normalize = (name: unknown) => (text(name) ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const isoDate = (value: string | undefined) => /^\d{4}-\d{2}-\d{2}/.exec(value ?? "")?.[0];

/** Jira status category (`new` / `indeterminate` / `done`) refined by the status name. */
export function mapJiraStatus(category: string, name: string): TicketStatus {
  if (category === "done") return /closed/i.test(name) ? "CLOSED" : "RESOLVED";
  if (category === "new") return "OPEN";
  return /wait|pending|hold/i.test(name) ? "WAITING" : "IN_PROGRESS";
}

export function normalizeAssetObject(object: unknown, typeNames: Map<string, string>): ExternalAssetRecord | null {
  const item = record(object);
  const externalId = text(item.id);
  if (!externalId) return null;
  const values = new Map<string, Record<string, unknown>>();
  for (const attribute of list(item.attributes).map(record)) {
    const name = normalize(
      record(attribute.objectTypeAttribute).name ?? typeNames.get(text(attribute.objectTypeAttributeId) ?? ""),
    );
    const value = record(list(attribute.objectAttributeValues)[0]);
    if (name) values.set(name, value);
  }
  const find = (names: readonly string[]) => names.map((name) => values.get(name)).find(Boolean) ?? {};
  // `value` holds the machine-readable form of dates; `displayValue` the label of references.
  const shown = (names: readonly string[]) => text(find(names).displayValue) ?? text(find(names).value);
  const date = (names: readonly string[]) => isoDate(text(find(names).value)) ?? isoDate(shown(names));
  const owner = find(ATTRIBUTES.owner);
  const user = record(owner.user);
  const ownerName = text(user.displayName) ?? shown(ATTRIBUTES.owner);
  const ownerEmail =
    text(user.emailAddress) ?? (ownerName?.includes("@") ? ownerName : undefined);
  return {
    externalId,
    assetTag: shown(ATTRIBUTES.assetTag),
    name: text(item.label) ?? text(item.name) ?? `Object ${externalId}`,
    category: text(record(item.objectType).name) ?? "Asset",
    serialNumber: shown(ATTRIBUTES.serialNumber),
    manufacturer: shown(ATTRIBUTES.manufacturer),
    modelName: shown(ATTRIBUTES.modelName),
    status: shown(ATTRIBUTES.status),
    ownerEmail: ownerEmail?.toLowerCase(),
    ownerName,
    locationName: shown(ATTRIBUTES.locationName),
    departmentName: shown(ATTRIBUTES.departmentName),
    purchaseDate: date(ATTRIBUTES.purchaseDate),
    warrantyExpiry: date(ATTRIBUTES.warrantyExpiry),
    raw: object,
  };
}

export class JiraConnector implements ItamConnector {
  readonly source = "JIRA" as const;
  private readonly root: string;
  private readonly api: string;

  constructor(private readonly config: JiraConfig) {
    assertServiceUrl(config.baseUrl);
    this.root = config.baseUrl.replace(/\/+$/, "");
    this.api = `${this.root}/rest/api/${config.deployment === "CLOUD" ? "3" : "2"}`;
  }

  private request(url: string, init: { method?: string; body?: unknown } = {}) {
    const { deployment, email, apiToken } = this.config;
    const basic = Buffer.from(`${email}:${apiToken}`).toString("base64");
    return requestJson("Jira", url, {
      ...init,
      headers: { Authorization: deployment === "CLOUD" ? `Basic ${basic}` : `Bearer ${apiToken}` },
      secrets: [apiToken, basic],
    });
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const me = record((await this.request(`${this.api}/myself`)).data);
      const account = text(me.displayName) ?? text(me.name);
      if (!account) return { ok: false, message: "The URL did not answer like a Jira server." };
      return { ok: true, message: `Connected to Jira as ${account}.`, details: { account } };
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      return { ok: false, message: error.message };
    }
  }

  private async assetsBase(): Promise<string> {
    if (this.config.deployment === "DATA_CENTER") return `${this.root}/rest/assets/1.0`;
    let workspaceId: string | undefined = this.config.workspaceId;
    if (!workspaceId) {
      const { data } = await this.request(`${this.root}/rest/servicedeskapi/assets/workspace`);
      workspaceId = text(record(list(record(data).values)[0]).workspaceId);
    }
    if (!workspaceId) throw new ConnectorError("No JSM Assets workspace is available to this account.");
    return `${CLOUD_ASSETS_URL}/${encodeURIComponent(workspaceId)}/v1`;
  }

  /** Turns licence / permission failures of the Assets API into an explanation. */
  private async assets<T>(work: (base: string) => Promise<T>): Promise<T> {
    try {
      return await work(await this.assetsBase());
    } catch (error) {
      if (error instanceof ConnectorError && (error.upstreamStatus === 403 || error.upstreamStatus === 404)) {
        throw new ConnectorError(
          `JSM Assets is unavailable. Check that it is licensed (JSM Premium/Enterprise or Data Center), ` +
            `that the workspace/schema ids are correct and that the account has access. ${error.message}`,
          error.upstreamStatus,
        );
      }
      throw error;
    }
  }

  private query(): string {
    const { objectSchemaId, aqlQuery } = this.config;
    const clauses = [objectSchemaId && `objectSchemaId = ${objectSchemaId}`, aqlQuery && `(${aqlQuery})`];
    const query = clauses.filter(Boolean).join(" AND ");
    if (!query) throw new ConnectorError("Configure an Assets object schema id or an AQL query to pull assets.");
    return query;
  }

  async pullAssets({ limit = DEFAULT_LIMIT }: { limit?: number } = {}): Promise<ExternalAssetRecord[]> {
    const qlQuery = this.query();
    const cloud = this.config.deployment === "CLOUD";
    return this.assets(async (base) => {
      const assets: ExternalAssetRecord[] = [];
      const typeNames = new Map<string, string>();
      for (let page = 0, seen = 0; seen < limit; page += 1) {
        const { data } = cloud
          ? await this.request(
              `${base}/object/aql?startAt=${page * PAGE}&maxResults=${PAGE}&includeAttributes=true`,
              { method: "POST", body: { qlQuery } },
            )
          : await this.request(
              `${base}/aql/objects?${new URLSearchParams({ qlQuery, page: String(page + 1), resultPerPage: String(PAGE), includeAttributes: "true" })}`,
            );
        const body = record(data);
        for (const attribute of list(body.objectTypeAttributes).map(record)) {
          typeNames.set(text(attribute.id) ?? "", text(attribute.name) ?? "");
        }
        const objects = list(cloud ? body.values : body.objectEntries);
        for (const object of objects.slice(0, limit - seen)) {
          const asset = normalizeAssetObject(object, typeNames);
          if (asset) assets.push(asset);
        }
        seen += objects.length;
        if (objects.length < PAGE || body.isLast === true || body.last === true) break;
      }
      return assets;
    });
  }

  async pushAsset(asset: ExternalAssetRecord): Promise<{ externalId: string; url?: string }> {
    const { objectTypeId } = this.config;
    if (!objectTypeId) {
      throw new ConnectorError("Writing assets is not supported until an Assets object type id is configured.");
    }
    return this.assets(async (base) => {
      const { data } = await this.request(`${base}/objecttype/${objectTypeId}/attributes`);
      const fields: [readonly string[], string | undefined][] = [
        [["name"], asset.name],
        [ATTRIBUTES.assetTag, asset.assetTag],
        [ATTRIBUTES.serialNumber, asset.serialNumber],
      ];
      const attributes = list(data).map(record).flatMap((definition) => {
        const value = fields.find(([names]) => names.includes(normalize(definition.name)))?.[1];
        return value ? [{ objectTypeAttributeId: text(definition.id), objectAttributeValues: [{ value }] }] : [];
      });
      if (!attributes.length) throw new ConnectorError("The configured object type has no writable matching attributes.");
      const existing = /^\d+$/.test(asset.externalId) ? asset.externalId : null;
      const saved = await this.request(`${base}/object/${existing ?? "create"}`, {
        method: existing ? "PUT" : "POST",
        body: { objectTypeId, attributes },
      });
      const id = text(record(saved.data).id) ?? existing;
      if (!id) throw new ConnectorError("Jira did not return the id of the saved object.");
      return { externalId: id };
    });
  }

  async createTicket(ticket: ExternalTicketInput): Promise<{ externalId: string; url?: string }> {
    const { projectKey, issueType, deployment } = this.config;
    if (!projectKey || !issueType) throw new ConnectorError("Configure a Jira project key and issue type first.");
    // Jira Cloud v3 takes Atlassian Document Format; v2 takes plain text.
    const description =
      deployment === "CLOUD"
        ? {
            type: "doc",
            version: 1,
            content: ticket.description
              .split(/\r?\n/)
              .map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
          }
        : ticket.description;
    const fields = {
      project: { key: projectKey },
      issuetype: { name: issueType },
      summary: ticket.title.replace(/\s+/g, " ").slice(0, 255),
      description,
    };
    const create = (body: unknown) => this.request(`${this.api}/issue`, { method: "POST", body });
    let response;
    try {
      response = await create({ fields: { ...fields, priority: { name: JIRA_PRIORITY[ticket.priority] } } });
    } catch (error) {
      // Some projects have no priority field or use a custom priority scheme.
      const rejected = error instanceof ConnectorError && error.upstreamStatus === 400 && /priority/i.test(error.message);
      if (!rejected) throw error;
      response = await create({ fields });
    }
    const key = text(record(response.data).key);
    if (!key) throw new ConnectorError("Jira did not return an issue key.");
    return { externalId: key, url: `${this.root}/browse/${key}` };
  }

  async getTicketStatus(externalId: string): Promise<{ status: TicketStatus; url?: string } | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(externalId)) return null;
    try {
      const { data } = await this.request(`${this.api}/issue/${externalId}?fields=status`);
      const status = record(record(record(data).fields).status);
      const category = text(record(status.statusCategory).key);
      if (!category) return null;
      return { status: mapJiraStatus(category, text(status.name) ?? ""), url: `${this.root}/browse/${externalId}` };
    } catch (error) {
      if (error instanceof ConnectorError && error.upstreamStatus === 404) return null;
      throw error;
    }
  }
}
