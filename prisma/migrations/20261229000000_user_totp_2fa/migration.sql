-- AlterTable
ALTER TABLE "User"
  ADD COLUMN "totpSecretEnc" TEXT,
  ADD COLUMN "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "totpEnabledAt" TIMESTAMP(3);
