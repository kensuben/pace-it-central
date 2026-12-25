export type AlertSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface NormalizedAlert {
  externalId: string;
  occurredAt: Date;
  ruleId: string | null;
  ruleLevel: number;
  ruleDescription: string;
  ruleGroups: string[];
  mitreIds: string[];
  agentId: string | null;
  agentName: string | null;
  agentIp: string | null;
  srcIp: string | null;
  dstIp: string | null;
  filePath: string | null;
  severity: AlertSeverity;
  rawJson: Record<string, unknown>;
}

export type AlertFetchResult =
  | {
      available: true;
      alerts: NormalizedAlert[];
      /** Pass as `since` on the next poll. */
      resumeFrom: Date;
    }
  | { available: false; alerts: []; message: string };

export interface AlertSourceAdapter {
  sourceKey: string;
  sourceType: "WAZUH" | "FIREWALL" | "ENTRA_ID" | "EDR" | "NETWORK" | "MANUAL";
  fetchRecentAlerts(since: Date): Promise<AlertFetchResult>;
}

export function severityFromLevel(level: number): AlertSeverity {
  if (level >= 12) return "CRITICAL";
  if (level >= 10) return "HIGH";
  if (level >= 7) return "MEDIUM";
  return "LOW";
}
