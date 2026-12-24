import { type GlpiConfig, type JiraConfig, loadConnectorConfig, missingSetting } from "./config";
import { GlpiConnector } from "./glpiConnector";
import { ConnectorError } from "./http";
import { JiraConnector } from "./jiraConnector";
import type { ConnectorSource, ItamConnector } from "./types";

export function buildConnector(source: ConnectorSource, config: GlpiConfig | JiraConfig): ItamConnector {
  const missing = missingSetting(source, config);
  if (missing) throw new ConnectorError(`${source} is not configured: ${missing}`);
  return source === "GLPI" ? new GlpiConnector(config as GlpiConfig) : new JiraConnector(config as JiraConfig);
}

export async function testConnector(source: ConnectorSource, overrides?: unknown) {
  const config = await loadConnectorConfig(source, overrides);
  const missing = missingSetting(source, config);
  if (missing) return { ok: false, message: missing };
  return buildConnector(source, config).testConnection();
}
