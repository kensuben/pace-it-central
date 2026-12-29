-- AlterTable
ALTER TABLE "SocAlertEvent" ADD COLUMN "dedupKey" TEXT;

-- AlterTable
ALTER TABLE "SocCase" ADD COLUMN "remediationKey" TEXT;

-- CreateIndex
CREATE INDEX "SocAlertEvent_sourceId_dedupKey_idx" ON "SocAlertEvent"("sourceId", "dedupKey");

-- CreateIndex
CREATE INDEX "SocCase_remediationKey_status_idx" ON "SocCase"("remediationKey", "status");
