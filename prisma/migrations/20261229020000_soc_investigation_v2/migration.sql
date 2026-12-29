-- AlterTable
ALTER TABLE "SocAlertEvent"
  ADD COLUMN "sourceRuleLevel" TEXT,
  ADD COLUMN "sourceKind" TEXT NOT NULL DEFAULT 'WCS_FINDING',
  ADD COLUMN "eventClass" TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "cveId" TEXT,
  ADD COLUMN "packageName" TEXT,
  ADD COLUMN "packageVersion" TEXT;

-- AlterTable
ALTER TABLE "SocCase"
  ADD COLUMN "eventClass" TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "priority" TEXT,
  ADD COLUMN "investigationPriority" TEXT,
  ADD COLUMN "environmentalRisk" TEXT,
  ADD COLUMN "riskLow" INTEGER,
  ADD COLUMN "riskHigh" INTEGER,
  ADD COLUMN "policyVersion" TEXT,
  ADD COLUMN "assetLinkStatus" TEXT,
  ADD COLUMN "assetLinkReason" TEXT,
  ADD COLUMN "evidenceJson" JSONB,
  ADD COLUMN "assessmentJson" JSONB,
  ADD COLUMN "reviewDueAt" TIMESTAMP(3);
