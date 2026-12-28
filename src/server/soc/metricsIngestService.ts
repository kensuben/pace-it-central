import { createHmac, timingSafeEqual } from "node:crypto";

import { getEncryptionSecret } from "@/lib/env";
import { getPrismaClient } from "@/server/db/client";

const RETENTION_MS = 48 * 3600_000;
const CLEANUP_EVERY_WRITES = 60;
const RANGE_MS: Record<string, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "12h": 12 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

let writeCounter = 0;

export interface StoredMetricValues {
  cpu: number | null;
  memory: number | null;
  storage: number | null;
  timestamp: string | null;
}

export interface StoredMetricsHistoryPoint {
  timestamp: string;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
}

export interface AgentMetricSampleInput {
  agentId: string;
  agentName?: string | null;
  hostname?: string | null;
  cpu: number | null;
  memory: number | null;
  storage: number | null;
  sampledAt?: Date;
}

export function getMetricsIngestToken(): string {
  const configured = process.env.SOC_METRICS_INGEST_TOKEN?.trim();
  if (configured && configured.length >= 16) return configured;
  return createHmac("sha256", getEncryptionSecret())
    .update("pace-soc-metrics-ingest-v1")
    .digest("hex");
}

export function getOptionalMetricsIngestToken(): string | null {
  try {
    return getMetricsIngestToken();
  } catch {
    return null;
  }
}

export function verifyMetricsIngestBearer(authHeader: string | null): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const candidate = authHeader.slice("Bearer ".length).trim();
  const expected = getOptionalMetricsIngestToken();
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function recordAgentMetricSample(sample: AgentMetricSampleInput) {
  const prisma = getPrismaClient();
  const row = await prisma.socAgentMetric.create({
    data: {
      agentId: sample.agentId,
      agentName: sample.agentName ?? null,
      hostname: sample.hostname ?? null,
      cpu: sample.cpu,
      memory: sample.memory,
      storage: sample.storage,
      sampledAt: sample.sampledAt ?? new Date(),
    },
  });

  writeCounter += 1;
  if (writeCounter % CLEANUP_EVERY_WRITES === 0) {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    void prisma.socAgentMetric
      .deleteMany({ where: { sampledAt: { lt: cutoff } } })
      .catch(() => undefined);
  }

  return row;
}

export async function getLatestStoredMetrics(
  agentId?: string,
): Promise<Map<string, StoredMetricValues>> {
  const found = new Map<string, StoredMetricValues>();
  try {
    const since = new Date(Date.now() - 24 * 60 * 60_000);
    const rows = await getPrismaClient().socAgentMetric.findMany({
      where: {
        sampledAt: { gte: since },
        ...(agentId ? { agentId } : {}),
      },
      orderBy: { sampledAt: "desc" },
      take: agentId ? 1 : 500,
    });
    for (const row of rows) {
      if (found.has(row.agentId)) continue;
      found.set(row.agentId, {
        cpu: row.cpu,
        memory: row.memory,
        storage: row.storage,
        timestamp: row.sampledAt.toISOString(),
      });
    }
  } catch {
    // Database unavailable or unmocked in isolated unit tests: fall back to Indexer/Syscollector.
  }
  return found;
}

export async function getStoredMetricsHistory(
  agentId: string,
  range: string,
  limit: number,
): Promise<StoredMetricsHistoryPoint[]> {
  try {
    const windowMs = RANGE_MS[range] ?? RANGE_MS["1h"];
    const since = new Date(Date.now() - windowMs);
    const rows = await getPrismaClient().socAgentMetric.findMany({
      where: {
        agentId,
        sampledAt: { gte: since },
      },
      orderBy: { sampledAt: "desc" },
      take: limit,
    });
    return rows.reverse().map((row) => ({
      timestamp: row.sampledAt.toISOString(),
      cpu: row.cpu,
      memory: row.memory,
      storage: row.storage,
    }));
  } catch {
    return [];
  }
}
