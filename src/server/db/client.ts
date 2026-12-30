import { PrismaPg } from "@prisma/adapter-pg";

import { Prisma, PrismaClient } from "@/generated/prisma/client";

// Hot reload preserves globalThis, including clients generated for an older schema.
const schemaSignature = JSON.stringify(
  Object.entries(Prisma).filter(([name]) => name.endsWith("ScalarFieldEnum")),
);

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaSchemaSignature?: string;
};

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL is required to connect to PostgreSQL.");
  }

  const rawMax = Number.parseInt(process.env.DB_POOL_MAX ?? "", 10);
  const max = Number.isFinite(rawMax) ? Math.max(2, Math.min(30, rawMax)) : 10;
  const adapter = new PrismaPg({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({ adapter });
}

export function getPrismaClient(): PrismaClient {
  if (globalForPrisma.prisma && globalForPrisma.prismaSchemaSignature !== schemaSignature) {
    const staleClient = globalForPrisma.prisma;
    globalForPrisma.prisma = undefined;
    void staleClient.$disconnect().catch((error: unknown) => {
      console.error("Could not disconnect stale Prisma Client", error);
    });
  }
  const client = globalForPrisma.prisma ?? createPrismaClient();

  // Always cache the singleton (including production) so every route & middleware shares one pg.Pool.
  globalForPrisma.prisma = client;
  globalForPrisma.prismaSchemaSignature = schemaSignature;

  return client;
}
