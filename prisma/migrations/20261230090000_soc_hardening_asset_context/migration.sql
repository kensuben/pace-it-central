-- Additive only: safe to deploy before the application and to keep after a rollback.
CREATE TYPE "AssetExposure" AS ENUM ('INTERNET_REACHABLE', 'INTERNAL_REACHABLE', 'LOCAL_PREREQ', 'CONSTRAINED_VERIFIED', 'UNKNOWN');
CREATE TYPE "AssetBusinessTier" AS ENUM ('TIER_0', 'PRODUCTION', 'STANDARD', 'LAB', 'UNKNOWN');
ALTER TABLE "AssetProfile" ADD COLUMN "exposure" "AssetExposure" NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "AssetProfile" ADD COLUMN "businessTier" "AssetBusinessTier" NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "UserSession" ADD COLUMN "authMethod" TEXT NOT NULL DEFAULT 'PASSWORD';
