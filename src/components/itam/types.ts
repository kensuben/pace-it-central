// JSON shapes returned by the ITAM APIs (dates are ISO strings).
import type {
  ASSET_STATUSES, ITAM_SOURCES, ORG_KINDS, TICKET_PRIORITIES, TICKET_SOURCES, TICKET_STATUSES,
} from "./format";

export type AssetStatus = (typeof ASSET_STATUSES)[number];
export type ItamSource = (typeof ITAM_SOURCES)[number];
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export type TicketSource = (typeof TICKET_SOURCES)[number];
export type OrgKind = (typeof ORG_KINDS)[number];

interface Ref { id: string; code: string; name: string }

export interface Asset {
  id: string;
  assetTag: string;
  name: string;
  category: string;
  serialNumber: string | null;
  manufacturer: string | null;
  modelName: string | null;
  status: AssetStatus;
  deviceInstanceId: string | null;
  ownerId: string | null;
  orgUnitId: string | null;
  locationId: string | null;
  purchaseDate: string | null;
  warrantyExpiry: string | null;
  purchaseCostVnd: number | null;
  notes: string | null;
  exposure?: string;
  businessTier?: string;
  externalSource: ItamSource;
  externalId: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  owner: { id: string; fullName: string; email: string } | null;
  orgUnit: Ref | null;
  location: Ref | null;
  deviceInstance: {
    id: string;
    hostname: string;
    displayName: string;
    status: string;
    managementIp: string | null;
    socLink: { wazuhAgentId: string; agentStatus: string | null; lastSyncedAt: string | null } | null;
  } | null;
}

export interface AssetSummary {
  total: number;
  inUse: number;
  unassigned: number;
  warrantyExpiringSoon: number;
  linkedToDigitalTwin: number;
  linkedToWazuh: number;
}

export interface OrgCounts {
  assetCount: number;
  personCount: number;
  activeDeviceCount: number;
  offlineDeviceCount: number;
}

export interface OrgUnit extends OrgCounts {
  id: string;
  code: string;
  name: string;
  kind: OrgKind;
  parentId: string | null;
  supportTeam: string | null;
  description: string | null;
  externalSource: ItamSource;
  subtree: OrgCounts;
}

export type OrgTreeNode = OrgUnit & { children: OrgTreeNode[] };
export interface OrgData { items: OrgUnit[]; tree: OrgTreeNode[] }

export interface Person {
  id: string;
  employeeCode: string | null;
  fullName: string;
  email: string;
  phone: string | null;
  title: string | null;
  departmentId: string | null;
  locationId: string | null;
  isActive: boolean;
  externalSource: ItamSource;
  department: Ref | null;
  location: Ref | null;
  _count: { assets: number };
}

export interface Ticket {
  id: string;
  ticketNumber: number;
  title: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  source: TicketSource;
  externalSource: ItamSource | null;
  externalId: string | null;
  externalUrl: string | null;
  socCaseId: string | null;
  deviceInstanceId: string | null;
  assetProfileId: string | null;
  assigneeId: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  assignee: { id: string; name: string; username: string } | null;
  createdBy: { id: string; name: string; username: string } | null;
}

export interface Contract {
  id: string;
  contractNumber: string;
  title: string;
  vendorName: string;
  kind: string;
  startDate: string;
  endDate: string;
  costVnd: number | null;
  orgUnitId: string | null;
  notes: string | null;
  expiringSoon: boolean;
  orgUnit: Ref | null;
  _count: { licenses: number };
}

export interface License {
  id: string;
  name: string;
  vendor: string;
  seatsTotal: number;
  seatsUsed: number;
  expiryDate: string | null;
  costVnd: number | null;
  contractId: string | null;
  licenseKeyConfigured: boolean;
  contract: { id: string; contractNumber: string; title: string } | null;
}

export interface DeviceOption { id: string; hostname: string; displayName: string; scenarioId: string }
export interface ScenarioOption { id: string; name: string }
export interface SocCaseOption { id: string; caseNumber: number; title: string }
