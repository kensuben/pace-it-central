import type { TicketPriority, TicketStatus } from "@/generated/prisma/client";

export type ConnectorSource = "GLPI" | "JIRA";
export type SyncDirection = "PULL" | "PUSH" | "BOTH";

export interface ExternalAssetRecord {
  externalId: string;
  assetTag?: string;
  name: string;
  category: string;
  serialNumber?: string;
  manufacturer?: string;
  modelName?: string;
  status?: string;
  ownerEmail?: string;
  ownerName?: string;
  locationName?: string;
  departmentName?: string;
  /** ISO date (`YYYY-MM-DD`). */
  purchaseDate?: string;
  /** ISO date (`YYYY-MM-DD`). */
  warrantyExpiry?: string;
  raw?: unknown;
}

export interface ExternalTicketInput {
  title: string;
  description: string;
  priority: TicketPriority;
}

export interface ExternalTicketRecord extends ExternalTicketInput {
  externalId: string;
  url?: string;
  status?: TicketStatus;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  details?: Record<string, unknown>;
}

export interface ItamConnector {
  readonly source: ConnectorSource;
  testConnection(): Promise<ConnectionTestResult>;
  pullAssets(opts?: { limit?: number }): Promise<ExternalAssetRecord[]>;
  pushAsset(asset: ExternalAssetRecord): Promise<{ externalId: string; url?: string }>;
  createTicket(ticket: ExternalTicketInput): Promise<{ externalId: string; url?: string }>;
  getTicketStatus(externalId: string): Promise<{ status: string; url?: string } | null>;
}
