-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'SOC_ANALYST', 'IT_ENGINEER', 'VIEWER');

-- CreateEnum
CREATE TYPE "AlertSourceType" AS ENUM ('WAZUH', 'FIREWALL', 'ENTRA_ID', 'EDR', 'NETWORK', 'MANUAL');

-- CreateEnum
CREATE TYPE "SocAlertOutcome" AS ENUM ('RESOLVED_AUTO', 'CLOSED_HUMAN', 'STILL_WORKING', 'ON_CASE', 'NEEDS_YOU', 'DISMISSED_NOISE', 'EXCLUDED', 'WAITING_TRIAGE', 'NOT_PICKED_UP');

-- CreateEnum
CREATE TYPE "SocCaseStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'NEEDS_APPROVAL', 'CONTAINED', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SocApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "OrgUnitKind" AS ENUM ('ORGANIZATION', 'LOCATION', 'DEPARTMENT');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_USE', 'IN_STOCK', 'MAINTENANCE', 'RETIRED', 'DISPOSED', 'LOST');

-- CreateEnum
CREATE TYPE "ExternalItamSource" AS ENUM ('NATIVE', 'GLPI', 'JIRA');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "TicketSource" AS ENUM ('MANUAL', 'SOC_AI', 'GLPI', 'JIRA');

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "actorUserId" TEXT,
ALTER COLUMN "scenarioId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'VIEWER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationConfig" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "configJson" JSONB NOT NULL,
    "secretsEnc" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertSource" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AlertSourceType" NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "configJson" JSONB,
    "lastPolledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocAlertEvent" (
    "id" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "ruleId" TEXT,
    "ruleLevel" INTEGER NOT NULL DEFAULT 0,
    "ruleDescription" TEXT NOT NULL,
    "ruleGroups" TEXT[],
    "mitreIds" TEXT[],
    "agentId" TEXT,
    "agentName" TEXT,
    "agentIp" TEXT,
    "srcIp" TEXT,
    "dstIp" TEXT,
    "filePath" TEXT,
    "severity" TEXT NOT NULL,
    "rawJson" JSONB NOT NULL,
    "outcome" "SocAlertOutcome" NOT NULL DEFAULT 'WAITING_TRIAGE',
    "confidence" INTEGER,
    "aiSummary" TEXT,
    "caseId" TEXT,
    "ticketId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "triagedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocAlertEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocCase" (
    "id" TEXT NOT NULL,
    "caseNumber" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "status" "SocCaseStatus" NOT NULL DEFAULT 'OPEN',
    "severity" TEXT NOT NULL,
    "confidence" INTEGER,
    "riskScore" INTEGER,
    "mitreIds" TEXT[],
    "deviceInstanceId" TEXT,
    "assetProfileId" TEXT,
    "assignedToId" TEXT,
    "ticketId" TEXT,
    "aiVerdict" TEXT,
    "falseCloseMeasured" BOOLEAN NOT NULL DEFAULT false,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocCaseRun" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "stepsJson" JSONB NOT NULL,
    "outputJson" JSONB,
    "error" TEXT,
    "durationMs" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SocCaseRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocApprovalAction" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "targetLabel" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "riskLevel" TEXT NOT NULL,
    "status" "SocApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "decidedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "executionResult" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocApprovalAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocRule" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "mitreTactic" TEXT,
    "mitreTechnique" TEXT,
    "mitreTechniqueId" TEXT,
    "wazuhRuleIds" TEXT[],
    "conditions" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "isExclusion" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceSocLink" (
    "id" TEXT NOT NULL,
    "deviceInstanceId" TEXT NOT NULL,
    "wazuhAgentId" TEXT NOT NULL,
    "wazuhAgentName" TEXT,
    "wazuhAgentIp" TEXT,
    "wazuhAgentMac" TEXT,
    "matchMethod" TEXT NOT NULL,
    "agentStatus" TEXT,
    "lastMetricsJson" JSONB,
    "vulnSummaryJson" JSONB,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeviceSocLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationUnit" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "OrgUnitKind" NOT NULL,
    "parentId" TEXT,
    "supportTeam" TEXT,
    "description" TEXT,
    "externalSource" "ExternalItamSource" NOT NULL DEFAULT 'NATIVE',
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "employeeCode" TEXT,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "title" TEXT,
    "departmentId" TEXT,
    "locationId" TEXT,
    "externalSource" "ExternalItamSource" NOT NULL DEFAULT 'NATIVE',
    "externalId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetProfile" (
    "id" TEXT NOT NULL,
    "assetTag" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "serialNumber" TEXT,
    "manufacturer" TEXT,
    "modelName" TEXT,
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_USE',
    "deviceInstanceId" TEXT,
    "ownerId" TEXT,
    "orgUnitId" TEXT,
    "locationId" TEXT,
    "purchaseDate" TIMESTAMP(3),
    "warrantyExpiry" TIMESTAMP(3),
    "purchaseCostVnd" DOUBLE PRECISION,
    "notes" TEXT,
    "externalSource" "ExternalItamSource" NOT NULL DEFAULT 'NATIVE',
    "externalId" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "contractNumber" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "vendorName" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "costVnd" DOUBLE PRECISION,
    "orgUnitId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SoftwareLicense" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "licenseKeyEnc" TEXT,
    "seatsTotal" INTEGER NOT NULL DEFAULT 1,
    "seatsUsed" INTEGER NOT NULL DEFAULT 0,
    "expiryDate" TIMESTAMP(3),
    "costVnd" DOUBLE PRECISION,
    "contractId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SoftwareLicense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItTicket" (
    "id" TEXT NOT NULL,
    "ticketNumber" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "source" "TicketSource" NOT NULL DEFAULT 'MANUAL',
    "externalSource" "ExternalItamSource",
    "externalId" TEXT,
    "externalUrl" TEXT,
    "socCaseId" TEXT,
    "deviceInstanceId" TEXT,
    "assetProfileId" TEXT,
    "assigneeId" TEXT,
    "createdById" TEXT,
    "resolutionNote" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItamSyncRun" (
    "id" TEXT NOT NULL,
    "connector" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "pulledCount" INTEGER NOT NULL DEFAULT 0,
    "pushedCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "summaryJson" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ItamSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");

-- CreateIndex
CREATE INDEX "UserSession_userId_idx" ON "UserSession"("userId");

-- CreateIndex
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationConfig_key_key" ON "IntegrationConfig"("key");

-- CreateIndex
CREATE UNIQUE INDEX "AlertSource_key_key" ON "AlertSource"("key");

-- CreateIndex
CREATE INDEX "SocAlertEvent_outcome_occurredAt_idx" ON "SocAlertEvent"("outcome", "occurredAt");

-- CreateIndex
CREATE INDEX "SocAlertEvent_caseId_idx" ON "SocAlertEvent"("caseId");

-- CreateIndex
CREATE INDEX "SocAlertEvent_agentId_idx" ON "SocAlertEvent"("agentId");

-- CreateIndex
CREATE UNIQUE INDEX "SocAlertEvent_sourceId_externalId_key" ON "SocAlertEvent"("sourceId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "SocCase_caseNumber_key" ON "SocCase"("caseNumber");

-- CreateIndex
CREATE INDEX "SocCase_status_createdAt_idx" ON "SocCase"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SocCase_assignedToId_idx" ON "SocCase"("assignedToId");

-- CreateIndex
CREATE INDEX "SocCase_deviceInstanceId_idx" ON "SocCase"("deviceInstanceId");

-- CreateIndex
CREATE INDEX "SocCaseRun_caseId_startedAt_idx" ON "SocCaseRun"("caseId", "startedAt");

-- CreateIndex
CREATE INDEX "SocApprovalAction_caseId_idx" ON "SocApprovalAction"("caseId");

-- CreateIndex
CREATE INDEX "SocApprovalAction_status_createdAt_idx" ON "SocApprovalAction"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SocRule_code_key" ON "SocRule"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceSocLink_deviceInstanceId_key" ON "DeviceSocLink"("deviceInstanceId");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceSocLink_wazuhAgentId_key" ON "DeviceSocLink"("wazuhAgentId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationUnit_code_key" ON "OrganizationUnit"("code");

-- CreateIndex
CREATE INDEX "OrganizationUnit_parentId_idx" ON "OrganizationUnit"("parentId");

-- CreateIndex
CREATE INDEX "OrganizationUnit_externalSource_externalId_idx" ON "OrganizationUnit"("externalSource", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Person_employeeCode_key" ON "Person"("employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "Person_email_key" ON "Person"("email");

-- CreateIndex
CREATE INDEX "Person_departmentId_idx" ON "Person"("departmentId");

-- CreateIndex
CREATE INDEX "Person_externalSource_externalId_idx" ON "Person"("externalSource", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "AssetProfile_assetTag_key" ON "AssetProfile"("assetTag");

-- CreateIndex
CREATE UNIQUE INDEX "AssetProfile_deviceInstanceId_key" ON "AssetProfile"("deviceInstanceId");

-- CreateIndex
CREATE INDEX "AssetProfile_status_idx" ON "AssetProfile"("status");

-- CreateIndex
CREATE INDEX "AssetProfile_ownerId_idx" ON "AssetProfile"("ownerId");

-- CreateIndex
CREATE INDEX "AssetProfile_orgUnitId_idx" ON "AssetProfile"("orgUnitId");

-- CreateIndex
CREATE INDEX "AssetProfile_externalSource_externalId_idx" ON "AssetProfile"("externalSource", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_contractNumber_key" ON "Contract"("contractNumber");

-- CreateIndex
CREATE INDEX "Contract_endDate_idx" ON "Contract"("endDate");

-- CreateIndex
CREATE INDEX "SoftwareLicense_contractId_idx" ON "SoftwareLicense"("contractId");

-- CreateIndex
CREATE INDEX "SoftwareLicense_expiryDate_idx" ON "SoftwareLicense"("expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "ItTicket_ticketNumber_key" ON "ItTicket"("ticketNumber");

-- CreateIndex
CREATE INDEX "ItTicket_status_priority_idx" ON "ItTicket"("status", "priority");

-- CreateIndex
CREATE INDEX "ItTicket_socCaseId_idx" ON "ItTicket"("socCaseId");

-- CreateIndex
CREATE INDEX "ItTicket_externalSource_externalId_idx" ON "ItTicket"("externalSource", "externalId");

-- CreateIndex
CREATE INDEX "ItamSyncRun_connector_startedAt_idx" ON "ItamSyncRun"("connector", "startedAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorUserId_timestamp_idx" ON "AuditLog"("actorUserId", "timestamp");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocAlertEvent" ADD CONSTRAINT "SocAlertEvent_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AlertSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocAlertEvent" ADD CONSTRAINT "SocAlertEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SocCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocCase" ADD CONSTRAINT "SocCase_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocCaseRun" ADD CONSTRAINT "SocCaseRun_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SocCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocApprovalAction" ADD CONSTRAINT "SocApprovalAction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SocCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocApprovalAction" ADD CONSTRAINT "SocApprovalAction_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceSocLink" ADD CONSTRAINT "DeviceSocLink_deviceInstanceId_fkey" FOREIGN KEY ("deviceInstanceId") REFERENCES "DeviceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationUnit" ADD CONSTRAINT "OrganizationUnit_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "OrganizationUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetProfile" ADD CONSTRAINT "AssetProfile_deviceInstanceId_fkey" FOREIGN KEY ("deviceInstanceId") REFERENCES "DeviceInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetProfile" ADD CONSTRAINT "AssetProfile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetProfile" ADD CONSTRAINT "AssetProfile_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetProfile" ADD CONSTRAINT "AssetProfile_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SoftwareLicense" ADD CONSTRAINT "SoftwareLicense_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItTicket" ADD CONSTRAINT "ItTicket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItTicket" ADD CONSTRAINT "ItTicket_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

