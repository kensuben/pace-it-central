import http from "node:http";
import https from "node:https";

import { getWazuhIndexerConfig, isTlsVerifyDisabled, type ServiceCredentials } from "../../../lib/env";
import { isSafeAdminServiceUrl, isValidAgentId } from "../../../lib/security";
import { decryptSecret } from "../../crypto";
import { getPrismaClient } from "../../db/client";
import { wcsLevelToNumeric } from "../alertStreamService";
import { FINDINGS_INDEX } from "../indexerClient";

import { severityFromLevel, type AlertFetchResult, type AlertSourceAdapter, type NormalizedAlert } from "./types";

const PAGE_SIZE = 500;
const MAX_PAGES = 10;
/** Re-read a little history so late-indexed documents are not missed; ingestion dedupes. */
const INDEX_LAG_MS = 2 * 60 * 1000;
export const DEFAULT_MIN_LEVEL = 5;
export const DEFAULT_EXCLUDED_RULE_IDS = ["100010"];

function parseMinLevel(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_MIN_LEVEL;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_MIN_LEVEL;
  return Math.max(0, Math.min(15, parsed));
}

function parseExcludedRuleIds(raw: string | undefined): string[] {
  if (raw === undefined) return [...DEFAULT_EXCLUDED_RULE_IDS];
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "none") return [];
  return trimmed
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export type IndexerTransport = (config: ServiceCredentials, body: unknown) => Promise<unknown>;

function wcsLevelsForMin(minLevel: number): string[] {
  if (minLevel >= 12) return ["critical"];
  if (minLevel >= 10) return ["high", "critical"];
  if (minLevel >= 7) return ["medium", "high", "critical"];
  if (minLevel >= 5) return ["low", "medium", "high", "critical"];
  return ["informational", "low", "medium", "high", "critical"];
}

/** node:http(s) rather than fetch so WAZUH_TLS_VERIFY=false can apply to this request only. */
const httpTransport: IndexerTransport = (config, body) =>
  new Promise((resolve, reject) => {
    const url = new URL(`${config.url}/${FINDINGS_INDEX}/_search?ignore_unavailable=true&allow_no_indices=true`);
    const payload = JSON.stringify(body);
    const request = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`,
        },
        rejectUnauthorized: !isTlsVerifyDisabled(),
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          if (response.statusCode !== 200) {
            reject(new Error(`Wazuh Indexer answered with HTTP ${response.statusCode}.`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("Wazuh Indexer returned invalid JSON."));
          }
        });
      },
    );
    request.on("error", reject);
    request.end(payload);
  });

/** Stored IntegrationConfig('wazuh') first, then environment. Null when not configured. */
export async function loadIndexerConfig(): Promise<ServiceCredentials | null> {
  const row = await getPrismaClient().integrationConfig.findUnique({ where: { key: "wazuh" } });
  const json = (row?.configJson ?? {}) as Record<string, unknown>;
  if (!row || typeof json.indexerUrl !== "string" || !json.indexerUrl) return getWazuhIndexerConfig();
  if (!row.isEnabled || typeof json.indexerUser !== "string" || !row.secretsEnc) return null;
  try {
    const secrets = JSON.parse(decryptSecret(row.secretsEnc)) as Record<string, unknown>;
    if (typeof secrets.indexerPassword !== "string" || !secrets.indexerPassword) return null;
    return {
      url: json.indexerUrl.replace(/\/+$/, ""),
      username: json.indexerUser,
      password: secrets.indexerPassword,
    };
  } catch {
    console.error("The stored Wazuh secret could not be decrypted.");
    return null;
  }
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function str(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return null;
}

function strings(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return list.filter((item): item is string => typeof item === "string" && item.length > 0);
}

export function normalizeWazuhHit(hit: unknown): NormalizedAlert | null {
  const { _id, _source } = record(hit);
  const source = record(_source);
  const wazuh = record(source.wazuh);
  const wcsRule = record(wazuh.rule);
  const wcsAgent = record(wazuh.agent);
  const rule = record(source.rule);
  const agent = record(source.agent);
  const data = record(source.data);
  const eventData = record(record(data.win).eventdata);
  const wcsSource = record(source.source);
  const wcsDest = record(source.destination);
  const wcsThreat = record(source.threat);
  const wcsEvent = record(source.event);
  const wcsFile = record(source.file);
  const wcsLogFile = record(record(source.log).file);
  const wcsHost = record(source.host);

  const externalId = str(_id, source.id);
  const occurredAt = new Date(str(source["@timestamp"], source.timestamp) ?? "");
  if (!externalId || Number.isNaN(occurredAt.getTime())) return null;

  const ruleLevel = wcsLevelToNumeric(wcsRule.level ?? rule.level);
  const rawAgentId = str(wcsAgent.id, agent.id);
  const hostIp = Array.isArray(wcsHost.ip) ? str(wcsHost.ip[0]) : str(wcsHost.ip);
  const groups = [...new Set([...strings(wcsRule.groups), ...strings(rule.groups), ...strings(wcsEvent.category)])];
  const mitreIds = [...new Set([...strings(record(wcsThreat.technique).id), ...strings(record(rule.mitre).id)])];
  const rawJson: Record<string, unknown> =
    typeof source.full_log !== "string" && typeof wcsEvent.original === "string"
      ? { ...source, full_log: wcsEvent.original }
      : source;
  return {
    externalId,
    occurredAt,
    ruleId: str(wcsRule.id, rule.id),
    ruleLevel,
    ruleDescription: str(wcsRule.title, wcsRule.description, rule.description, source.message) ?? "No description",
    ruleGroups: groups,
    mitreIds,
    agentId: isValidAgentId(rawAgentId) ? rawAgentId : null,
    agentName: str(wcsAgent.name, agent.name, wcsHost.name),
    agentIp: str(wcsAgent.ip, agent.ip, hostIp),
    srcIp: str(wcsSource.ip, data.srcip, data.src_ip, eventData.ipAddress),
    dstIp: str(wcsDest.ip, data.dstip, data.dest_ip, data.dst_ip),
    filePath: str(wcsFile.path, record(source.syscheck).path, wcsLogFile.path, data.file),
    severity: severityFromLevel(ruleLevel),
    rawJson,
  };
}

export function createWazuhAdapter(
  options: {
    transport?: IndexerTransport;
    loadConfig?: typeof loadIndexerConfig;
    minLevel?: number;
    excludedRuleIds?: string[];
  } = {},
): AlertSourceAdapter {
  const transport = options.transport ?? httpTransport;
  const loadConfig = options.loadConfig ?? loadIndexerConfig;
  const minLevel =
    options.minLevel !== undefined
      ? Math.max(0, Math.min(15, Math.trunc(options.minLevel)))
      : parseMinLevel(process.env.SOC_INGEST_MIN_LEVEL);
  const excludedRuleIds =
    options.excludedRuleIds !== undefined
      ? options.excludedRuleIds.map((id) => id.trim()).filter(Boolean)
      : parseExcludedRuleIds(process.env.SOC_INGEST_EXCLUDE_RULE_IDS);

  return {
    sourceKey: "wazuh",
    sourceType: "WAZUH",
    async fetchRecentAlerts(since: Date): Promise<AlertFetchResult> {
      const unavailable = (message: string): AlertFetchResult => ({ available: false, alerts: [], message });
      try {
        const config = await loadConfig();
        if (!config) return unavailable("Wazuh Indexer is not configured.");
        if (!isSafeAdminServiceUrl(config.url)) return unavailable("Wazuh Indexer URL is not allowed.");

        const filter: object[] = [{ range: { "@timestamp": { gte: since.toISOString() } } }];
        if (minLevel > 0) {
          filter.push({
            bool: {
              should: [
                { range: { "rule.level": { gte: minLevel } } },
                { terms: { "wazuh.rule.level": wcsLevelsForMin(minLevel) } },
              ],
              minimum_should_match: 1,
            },
          });
        }
        const mustNot: object[] =
          excludedRuleIds.length > 0
            ? [
                { terms: { "rule.id": excludedRuleIds } },
                { terms: { "wazuh.rule.id": excludedRuleIds } },
              ]
            : [];
        const query = { bool: { filter, ...(mustNot.length ? { must_not: mustNot } : {}) } };

        const startedAt = Date.now();
        const alerts: NormalizedAlert[] = [];
        let searchAfter: unknown;
        let truncated = true;
        for (let page = 0; page < MAX_PAGES && truncated; page += 1) {
          const response = record(
            await transport(config, {
              size: PAGE_SIZE,
              sort: [{ "@timestamp": "asc" }, { id: { order: "asc", unmapped_type: "keyword" } }],
              query,
              ...(searchAfter ? { search_after: searchAfter } : {}),
            }),
          );
          const hits = record(response.hits).hits;
          const list = Array.isArray(hits) ? hits : [];
          for (const hit of list) {
            const alert = normalizeWazuhHit(hit);
            if (alert) alerts.push(alert);
          }
          searchAfter = record(list.at(-1)).sort;
          truncated = list.length === PAGE_SIZE && Boolean(searchAfter);
        }

        const last = alerts.at(-1)?.occurredAt;
        const resumeFrom =
          truncated && last ? last : new Date(Math.max(since.getTime(), startedAt - INDEX_LAG_MS));
        return { available: true, alerts, resumeFrom };
      } catch (error) {
        return unavailable(error instanceof Error ? error.message : "Wazuh Indexer request failed.");
      }
    },
  };
}
