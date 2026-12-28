CREATE TABLE "SocAgentMetric" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "agentName" TEXT,
    "hostname" TEXT,
    "cpu" DOUBLE PRECISION,
    "memory" DOUBLE PRECISION,
    "storage" DOUBLE PRECISION,
    "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocAgentMetric_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SocAgentMetric_agentId_sampledAt_idx" ON "SocAgentMetric"("agentId", "sampledAt");
CREATE INDEX "SocAgentMetric_sampledAt_idx" ON "SocAgentMetric"("sampledAt");
