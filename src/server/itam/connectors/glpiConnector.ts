import type { TicketPriority, TicketStatus } from "@/generated/prisma/client";
import { escapeHtml } from "@/lib/security";

import type { GlpiConfig } from "./config";
import { assertServiceUrl, ConnectorError, list, record, requestJson, text } from "./http";
import type { ConnectionTestResult, ExternalAssetRecord, ExternalTicketInput, ItamConnector } from "./types";

const PAGE = 200;
const DEFAULT_LIMIT = 2000;
const ITEM_TYPES = [
  { type: "Computer", category: "Computer", modelField: "computermodels_id" },
  { type: "NetworkEquipment", category: "Network Equipment", modelField: "networkequipmentmodels_id" },
] as const;

export const GLPI_PRIORITY: Record<TicketPriority, number> = { LOW: 2, MEDIUM: 3, HIGH: 4, CRITICAL: 5 };
const GLPI_STATUS: Record<number, TicketStatus> = {
  1: "OPEN",
  2: "IN_PROGRESS",
  3: "IN_PROGRESS",
  4: "WAITING",
  5: "RESOLVED",
  6: "CLOSED",
};

type Call = (path: string, init?: { method?: string; body?: unknown }) => Promise<{ data: unknown; headers: Headers }>;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#38;": "&", "&#60;": "<", "&#62;": ">", "&#39;": "'" };

/** Dropdown value: unset references come back as 0, "" or "&nbsp;". GLPI also HTML-encodes text. */
function label(value: unknown): string | undefined {
  if (Array.isArray(value)) return label(value[0]);
  if (value === 0) return undefined;
  const raw = text(value)?.replace(/&(amp|lt|gt|quot|#38|#60|#62|#39);/g, (entity) => ENTITIES[entity]);
  return raw === "0" || raw === "&nbsp;" ? undefined : raw;
}

const isoDate = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(text(value) ?? "")?.[0];

function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** Numeric id of the user behind an expanded `users_id`, taken from the item's HATEOAS links. */
function userId(item: Record<string, unknown>): string | undefined {
  for (const link of list(item.links).map(record)) {
    if (link.rel !== "User") continue;
    const id = /\/User\/(\d+)$/.exec(text(link.href) ?? "")?.[1];
    if (id) return id;
  }
  return undefined;
}

export class GlpiConnector implements ItamConnector {
  readonly source = "GLPI" as const;
  private readonly root: string;

  constructor(private readonly config: GlpiConfig) {
    assertServiceUrl(config.baseUrl);
    this.root = config.baseUrl.replace(/\/+$/, "").replace(/\/apirest\.php$/, "");
  }

  private async request(path: string, headers: Record<string, string>, init: { method?: string; body?: unknown } = {}) {
    const { appToken, userToken } = this.config;
    return requestJson("GLPI", `${this.root}/apirest.php${path}`, {
      ...init,
      headers: { ...(appToken ? { "App-Token": appToken } : {}), ...headers },
      secrets: [appToken, userToken, headers["Session-Token"] ?? ""],
    });
  }

  private async withSession<T>(work: (call: Call) => Promise<T>): Promise<T> {
    const { data } = await this.request("/initSession", { Authorization: `user_token ${this.config.userToken}` });
    const token = text(record(data).session_token);
    if (!token) throw new ConnectorError("GLPI did not return a session token.");
    const session = { "Session-Token": token };
    try {
      return await work((path, init) => this.request(path, session, init));
    } finally {
      await this.request("/killSession", session).catch(() => console.warn("GLPI killSession failed."));
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const profiles = await this.withSession(async (call) =>
        list(record((await call("/getMyProfiles")).data).myprofiles).map((item) => label(record(item).name)),
      );
      return { ok: true, message: "Connected to GLPI.", details: { profiles: profiles.filter(Boolean) } };
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      return { ok: false, message: error.message };
    }
  }

  /** All rows of an item type up to `limit`, fetched in GLPI range pages. */
  private async fetchAll(call: Call, path: string, limit: number): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    while (rows.length < limit) {
      const start = rows.length;
      const end = Math.min(start + PAGE, limit) - 1;
      const { data, headers } = await call(`${path}&range=${start}-${end}`);
      const page = list(data).map(record);
      rows.push(...page);
      const total = Number(headers.get("content-range")?.split("/")[1]);
      if (page.length < end - start + 1 || (total && rows.length >= total)) break;
    }
    return rows;
  }

  /** Purchase and warranty data. Best effort: the profile may not grant access to financial information. */
  private async fetchFinancials(call: Call) {
    const result = new Map<string, { purchaseDate?: string; warrantyExpiry?: string }>();
    try {
      for (const row of await this.fetchAll(call, "/Infocom?sort=1", DEFAULT_LIMIT * 5)) {
        const start = isoDate(row.warranty_date) ?? isoDate(row.buy_date);
        const months = Number(row.warranty_duration);
        result.set(`${row.itemtype}:${row.items_id}`, {
          purchaseDate: isoDate(row.buy_date),
          // -1 means lifetime warranty: there is no expiry date to record.
          warrantyExpiry: start && months > 0 ? addMonths(start, months) : undefined,
        });
      }
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      console.warn(`GLPI financial data unavailable: ${error.message}`);
    }
    return result;
  }

  private async fetchUser(call: Call, id: string) {
    try {
      const user = record((await call(`/User/${id}`)).data);
      const emails = list((await call(`/User/${id}/UserEmail`)).data).map(record);
      const email = text((emails.find((item) => Number(item.is_default) === 1) ?? emails[0])?.email);
      const fullName = [label(user.firstname), label(user.realname)].filter(Boolean).join(" ");
      return { ownerEmail: email?.toLowerCase(), ownerName: fullName || label(user.name) };
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      return {};
    }
  }

  async pullAssets({ limit = DEFAULT_LIMIT }: { limit?: number } = {}): Promise<ExternalAssetRecord[]> {
    return this.withSession(async (call) => {
      const financials = await this.fetchFinancials(call);
      const users = new Map<string, Awaited<ReturnType<GlpiConnector["fetchUser"]>>>();
      const assets: ExternalAssetRecord[] = [];
      for (const { type, category, modelField } of ITEM_TYPES) {
        if (assets.length >= limit) break;
        const items = await this.fetchAll(call, `/${type}?expand_dropdowns=true`, limit - assets.length);
        for (const item of items) {
          if (Number(item.is_deleted) === 1 || Number(item.is_template) === 1) continue;
          const id = text(item.id);
          if (!id) continue;
          const ownerId = userId(item);
          let owner = ownerId ? users.get(ownerId) : undefined;
          if (ownerId && !owner) {
            owner = await this.fetchUser(call, ownerId);
            users.set(ownerId, owner);
          }
          assets.push({
            externalId: `${type}:${id}`,
            assetTag: label(item.otherserial),
            name: label(item.name) ?? `${category} ${id}`,
            category,
            serialNumber: label(item.serial),
            manufacturer: label(item.manufacturers_id),
            modelName: label(item[modelField]),
            status: label(item.states_id),
            ownerName: label(item.users_id),
            ...owner,
            locationName: label(item.locations_id),
            departmentName: label(item.groups_id),
            ...financials.get(`${type}:${id}`),
            raw: item,
          });
        }
      }
      return assets;
    });
  }

  async pushAsset(asset: ExternalAssetRecord): Promise<{ externalId: string; url?: string }> {
    const linked = /^(Computer|NetworkEquipment):(\d+)$/.exec(asset.externalId);
    const type = linked?.[1] ?? (/network|switch|router|firewall|access.?point/i.test(asset.category) ? "NetworkEquipment" : "Computer");
    // Dropdown fields (manufacturer, model, state) need GLPI ids, so only plain fields are written.
    const input = { name: asset.name, serial: asset.serialNumber, otherserial: asset.assetTag };
    const id = await this.withSession(async (call) => {
      if (linked) {
        await call(`/${type}/${linked[2]}`, { method: "PUT", body: { input } });
        return linked[2];
      }
      return text(record((await call(`/${type}`, { method: "POST", body: { input } })).data).id);
    });
    if (!id) throw new ConnectorError("GLPI did not return the id of the saved item.");
    return { externalId: `${type}:${id}`, url: `${this.root}/front/${type.toLowerCase()}.form.php?id=${id}` };
  }

  private ticketUrl(id: string) {
    return `${this.root}/front/ticket.form.php?id=${id}`;
  }

  async createTicket(ticket: ExternalTicketInput): Promise<{ externalId: string; url?: string }> {
    const input = {
      name: ticket.title,
      content: escapeHtml(ticket.description).replace(/\r?\n/g, "<br>"),
      priority: GLPI_PRIORITY[ticket.priority],
      urgency: GLPI_PRIORITY[ticket.priority],
    };
    const id = await this.withSession(async (call) =>
      text(record((await call("/Ticket", { method: "POST", body: { input } })).data).id),
    );
    if (!id) throw new ConnectorError("GLPI did not return a ticket id.");
    return { externalId: id, url: this.ticketUrl(id) };
  }

  async getTicketStatus(externalId: string): Promise<{ status: TicketStatus; url?: string } | null> {
    if (!/^\d+$/.test(externalId)) return null;
    return this.withSession(async (call) => {
      try {
        const status = GLPI_STATUS[Number(record((await call(`/Ticket/${externalId}`)).data).status)];
        return status ? { status, url: this.ticketUrl(externalId) } : null;
      } catch (error) {
        if (error instanceof ConnectorError && error.upstreamStatus === 404) return null;
        throw error;
      }
    });
  }
}
