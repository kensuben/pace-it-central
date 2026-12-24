import { describe, expect, it, vi } from "vitest";

import {
  addressInScope,
  cidrSchema,
  DISCOVERY_CONTRACT_VERSION,
  finalizeSchema,
  scopeSchema,
} from "@/domain/discovery/contracts";
import type { DiscoveryPrincipal } from "@/server/discovery/auth";
import type { DiscoveryRepository } from "@/server/repositories/discoveryRepository";
import { DiscoveryService } from "@/server/services/discoveryService";

const RUN_UUID = "11111111-1111-4111-8111-111111111111";
const BATCH_UUID = "22222222-2222-4222-8222-222222222222";
const LEASE_UUID = "33333333-3333-4333-8333-333333333333";
const CHECKSUM = "a".repeat(64);
const NOW_ISO = "2026-12-24T00:00:00.000Z";

const adminPrincipal: DiscoveryPrincipal = {
  id: "user-admin",
  role: "ADMIN",
  campusIds: ["campus-1"],
};

const viewerPrincipal: DiscoveryPrincipal = {
  id: "user-viewer",
  role: "VIEWER",
  campusIds: ["campus-1"],
};

const editorPrincipal: DiscoveryPrincipal = {
  id: "user-editor",
  role: "EDITOR",
  campusIds: ["campus-1"],
};

const collectorPrincipal: DiscoveryPrincipal = {
  id: "collector-principal",
  role: "COLLECTOR",
  campusIds: ["campus-1"],
  collectorId: "col-1",
};

function createMockRepository(): DiscoveryRepository {
  return {
    listCollectors: vi.fn().mockResolvedValue([{ id: "col-1" }]),
    createCollector: vi.fn().mockResolvedValue({ id: "col-1", campusId: "campus-1" }),
    findCollector: vi.fn().mockResolvedValue({
      id: "col-1",
      campusId: "campus-1",
      enabled: true,
      mode: "MOCK",
    }),
    listScopes: vi.fn().mockResolvedValue([{ id: "scope-1" }]),
    createScope: vi.fn().mockResolvedValue({ id: "scope-1", campusId: "campus-1" }),
    findScope: vi.fn().mockResolvedValue({ id: "scope-1", campusId: "campus-1" }),
    findRunContext: vi.fn().mockResolvedValue({
      id: "run-1",
      scopeId: "scope-1",
      scope: { campusId: "campus-1" },
    }),
    listRuns: vi.fn().mockResolvedValue([{ id: "run-1" }]),
    getRun: vi.fn().mockResolvedValue({ id: "run-1", status: "QUEUED" }),
    createRun: vi.fn().mockResolvedValue({ id: "run-1", status: "QUEUED" }),
    cancel: vi.fn().mockResolvedValue({ id: "run-1", status: "CANCELLED" }),
    reap: vi.fn().mockResolvedValue(undefined),
    claim: vi.fn().mockResolvedValue({ runId: "run-1", leaseToken: LEASE_UUID }),
    heartbeat: vi.fn().mockResolvedValue({ ok: true }),
    ingest: vi.fn().mockResolvedValue({ accepted: true }),
    finalize: vi.fn().mockResolvedValue({ id: "run-1", status: "SUCCEEDED" }),
  } as unknown as DiscoveryRepository;
}

describe("discovery contracts", () => {
  it("validates canonical IPv4 CIDRs of /22 or smaller", () => {
    expect(cidrSchema.safeParse("10.0.1.0/24").success).toBe(true);
    expect(cidrSchema.safeParse("10.0.1.5/24").success).toBe(false);
    expect(cidrSchema.safeParse("10.0.0.0/20").success).toBe(false);
    expect(cidrSchema.safeParse("invalid").success).toBe(false);
  });

  it("enforces scopeSchema size, non-overlap, and exclusion rules", () => {
    const base = {
      campusId: "campus-1",
      collectorId: "col-1",
      name: "Lab",
      networkDomain: "corp",
      mode: "MOCK" as const,
      cidrs: ["10.0.1.0/24"],
      exclusions: ["10.0.1.1"],
    };
    expect(scopeSchema.safeParse(base).success).toBe(true);

    // Exceeds 1024 addresses (/22 = 1024, + /30 = 1028)
    expect(
      scopeSchema.safeParse({
        ...base,
        cidrs: ["10.0.0.0/22", "10.0.4.0/30"],
        exclusions: [],
      }).success,
    ).toBe(false);

    // Overlapping CIDRs
    expect(
      scopeSchema.safeParse({
        ...base,
        cidrs: ["10.0.1.0/24", "10.0.1.0/25"],
        exclusions: [],
      }).success,
    ).toBe(false);

    // Exclusion outside scope
    expect(
      scopeSchema.safeParse({
        ...base,
        exclusions: ["192.168.1.1"],
      }).success,
    ).toBe(false);
  });

  it("enforces finalizeSchema manifest, source uniqueness, and SUCCEEDED constraints", () => {
    const valid = {
      runId: "run-1",
      leaseToken: LEASE_UUID,
      manifest: [{ batchId: BATCH_UUID, checksum: CHECKSUM }],
      status: "SUCCEEDED" as const,
      sources: [{ source: "MOCK" as const, status: "COMPLETE" as const }],
    };
    expect(finalizeSchema.safeParse(valid).success).toBe(true);

    // Duplicate manifest batchId
    expect(
      finalizeSchema.safeParse({
        ...valid,
        manifest: [
          { batchId: BATCH_UUID, checksum: CHECKSUM },
          { batchId: BATCH_UUID, checksum: CHECKSUM },
        ],
      }).success,
    ).toBe(false);

    // Duplicate source
    expect(
      finalizeSchema.safeParse({
        ...valid,
        sources: [
          { source: "MOCK", status: "COMPLETE" },
          { source: "MOCK", status: "COMPLETE" },
        ],
      }).success,
    ).toBe(false);

    // SUCCEEDED with incomplete source or errorCode
    expect(
      finalizeSchema.safeParse({
        ...valid,
        sources: [{ source: "MOCK", status: "PARTIAL" }],
      }).success,
    ).toBe(false);
    expect(
      finalizeSchema.safeParse({
        ...valid,
        sources: [{ source: "MOCK", status: "COMPLETE", errorCode: "TIMEOUT" }],
      }).success,
    ).toBe(false);
  });

  it("checks addressInScope accurately", () => {
    const scope = { cidrs: ["10.0.1.0/24"], exclusions: ["10.0.1.10"] };
    expect(addressInScope("10.0.1.20", scope)).toBe(true);
    expect(addressInScope("10.0.1.10", scope)).toBe(false);
    expect(addressInScope("10.0.2.20", scope)).toBe(false);
    expect(addressInScope("10.0.1.20", { cidrs: ["bad-cidr"], exclusions: [] })).toBe(false);
  });
});

describe("DiscoveryService", () => {
  it("lists discovery state for ADMIN and VIEWER, rejects COLLECTOR", async () => {
    const repo = createMockRepository();
    const service = new DiscoveryService(repo);

    await expect(service.list(adminPrincipal)).resolves.toMatchObject({
      mode: "MOCK",
      collectors: [{ id: "col-1" }],
      scopes: [{ id: "scope-1" }],
      runs: [{ id: "run-1" }],
    });
    await expect(service.list(viewerPrincipal)).resolves.toMatchObject({ mode: "MOCK" });
    await expect(service.list(collectorPrincipal)).rejects.toMatchObject({ status: 403 });
  });

  it("creates collectors with role, input, and campus checks", async () => {
    const repo = createMockRepository();
    const service = new DiscoveryService(repo);
    const input = { id: "col-1", campusId: "campus-1", name: "Core Collector", mode: "MOCK" };

    await expect(service.createCollector(input, adminPrincipal)).resolves.toMatchObject({
      id: "col-1",
    });
    await expect(service.createCollector({ ...input, mode: "REAL" }, adminPrincipal)).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.createCollector({ ...input, campusId: "campus-other" }, adminPrincipal),
    ).rejects.toMatchObject({ status: 403 });
    await expect(service.createCollector(input, viewerPrincipal)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("creates scopes and validates collector state", async () => {
    const repo = createMockRepository();
    const service = new DiscoveryService(repo);
    const input = {
      campusId: "campus-1",
      collectorId: "col-1",
      name: "Floor 1",
      networkDomain: "corp",
      mode: "MOCK",
      cidrs: ["10.0.1.0/24"],
    };

    await expect(service.createScope(input, adminPrincipal)).resolves.toMatchObject({
      id: "scope-1",
    });

    vi.mocked(repo.findCollector).mockResolvedValueOnce(null);
    await expect(service.createScope(input, adminPrincipal)).rejects.toMatchObject({
      status: 400,
      code: "INVALID_COLLECTOR",
    });

    vi.mocked(repo.findCollector).mockResolvedValueOnce({
      id: "col-1",
      campusId: "campus-other",
      enabled: true,
      mode: "MOCK",
    } as never);
    await expect(service.createScope(input, adminPrincipal)).rejects.toMatchObject({ status: 400 });

    vi.mocked(repo.findCollector).mockResolvedValueOnce({
      id: "col-1",
      campusId: "campus-1",
      enabled: false,
      mode: "MOCK",
    } as never);
    await expect(service.createScope(input, adminPrincipal)).rejects.toMatchObject({ status: 400 });
  });

  it("creates, retrieves, and cancels runs with authorization checks", async () => {
    const repo = createMockRepository();
    const service = new DiscoveryService(repo);
    const runInput = {
      scopeId: "scope-1",
      scenarioId: "scenario-proposed",
      idempotencyKey: RUN_UUID,
    };

    await expect(service.createRun(runInput, editorPrincipal)).resolves.toMatchObject({
      id: "run-1",
    });
    expect(repo.reap).toHaveBeenCalledWith({ id: "scope-1" });

    vi.mocked(repo.findScope).mockResolvedValueOnce(null);
    await expect(service.createRun(runInput, editorPrincipal)).rejects.toMatchObject({
      status: 404,
      code: "SCOPE_NOT_FOUND",
    });

    vi.mocked(repo.findScope).mockResolvedValueOnce({
      id: "scope-1",
      campusId: "campus-other",
    } as never);
    await expect(service.createRun(runInput, editorPrincipal)).rejects.toMatchObject({
      status: 403,
    });

    await expect(service.getRun("run-1", viewerPrincipal)).resolves.toMatchObject({ id: "run-1" });
    await expect(service.cancelRun("run-1", editorPrincipal)).resolves.toMatchObject({
      status: "CANCELLED",
    });

    vi.mocked(repo.findRunContext).mockResolvedValueOnce(null);
    await expect(service.getRun("missing", viewerPrincipal)).rejects.toMatchObject({
      status: 404,
      code: "RUN_NOT_FOUND",
    });
  });

  it("runs collector lifecycle operations and rejects unauthorized or invalid calls", async () => {
    const repo = createMockRepository();
    const service = new DiscoveryService(repo);

    await expect(service.claim(collectorPrincipal)).resolves.toMatchObject({ runId: "run-1" });
    await expect(
      service.heartbeat({ runId: "run-1", leaseToken: LEASE_UUID }, collectorPrincipal),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      service.ingest(
        {
          runId: "run-1",
          leaseToken: LEASE_UUID,
          batchId: BATCH_UUID,
          contractVersion: DISCOVERY_CONTRACT_VERSION,
          devices: [
            {
              id: "dev-1",
              ip: "10.0.1.5",
              seenAt: NOW_ISO,
              source: "MOCK",
              interfaces: [],
            },
          ],
          links: [],
        },
        collectorPrincipal,
      ),
    ).resolves.toMatchObject({ accepted: true });
    await expect(
      service.finalize(
        {
          runId: "run-1",
          leaseToken: LEASE_UUID,
          manifest: [{ batchId: BATCH_UUID, checksum: CHECKSUM }],
          status: "SUCCEEDED",
          sources: [{ source: "MOCK", status: "COMPLETE" }],
        },
        collectorPrincipal,
      ),
    ).resolves.toMatchObject({ status: "SUCCEEDED" });

    // Non-collector role
    await expect(service.claim(adminPrincipal)).rejects.toMatchObject({ status: 403 });

    // Collector without collectorId
    await expect(
      service.claim({ ...collectorPrincipal, collectorId: undefined }),
    ).rejects.toMatchObject({ status: 403, code: "INVALID_COLLECTOR" });

    // Disabled collector
    vi.mocked(repo.findCollector).mockResolvedValueOnce({
      id: "col-1",
      campusId: "campus-1",
      enabled: false,
      mode: "MOCK",
    } as never);
    await expect(service.claim(collectorPrincipal)).rejects.toMatchObject({
      status: 403,
      code: "INVALID_COLLECTOR",
    });

    // Invalid payload
    await expect(service.heartbeat({ runId: "run-1" }, collectorPrincipal)).rejects.toMatchObject({
      status: 400,
    });
  });
});
