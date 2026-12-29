import { describe, expect, it } from "vitest";

import { collectorSchema, scopeSchema } from "@/domain/discovery/contracts";
import { reconcileDiscoveryRun } from "@/domain/discovery/reconciliation";

describe("discovery LIVE mode contracts", () => {
  it("accepts MOCK and LIVE modes while rejecting arbitrary values", () => {
    const base = { id: "col-1", campusId: "campus-1", name: "Core" };
    expect(collectorSchema.safeParse({ ...base, mode: "MOCK" }).success).toBe(true);
    expect(collectorSchema.safeParse({ ...base, mode: "LIVE" }).success).toBe(true);
    expect(collectorSchema.safeParse({ ...base, mode: "REAL" }).success).toBe(false);

    const scopeBase = {
      campusId: "campus-1",
      collectorId: "col-1",
      name: "VLAN 10",
      networkDomain: "corp",
      cidrs: ["10.10.0.0/24"],
    };
    expect(scopeSchema.safeParse({ ...scopeBase, mode: "LIVE" }).success).toBe(true);
    expect(scopeSchema.safeParse({ ...scopeBase, mode: "REAL" }).success).toBe(false);
  });
});

describe("reconcileDiscoveryRun", () => {
  it("matches by SERIAL > IP > HOSTNAME, detects drift, missing devices, shadow IT, and links", () => {
    const snapshot = {
      devices: [
        {
          id: "d-core",
          hostname: "core-sw-01",
          serialNumber: "SN-CORE-1",
          managementIp: "10.10.0.1",
          ports: [{ id: "p1", name: "Gi0/1" }],
        },
        {
          id: "d-acc",
          hostname: "acc-sw-02",
          managementIp: "10.10.0.2",
          ports: [{ id: "p2", name: "Gi0/1" }],
        },
        {
          id: "d-ap",
          hostname: "ap-floor-3",
          managementIp: "10.10.0.3",
          ports: [],
        },
        {
          id: "d-missing",
          hostname: "printer-09",
          managementIp: "10.10.0.9",
          ports: [],
        },
      ],
      links: [
        { id: "l1", sourcePortId: "p1", targetPortId: "p2" },
      ],
    };

    const batches = [
      {
        devices: [
          {
            id: "obs-1",
            ip: "10.10.0.250", // IP drift! Matched by serial
            hostname: "core-sw-01.pace.edu.vn",
            serialNumber: "sn-core-1",
            source: "ARP",
            seenAt: "2026-12-29T00:00:00Z",
          },
          {
            id: "obs-2",
            ip: "10.10.0.2", // Matched by IP, hostname drift!
            hostname: "renamed-acc-02",
            source: "ARP",
            seenAt: "2026-12-29T00:00:00Z",
          },
          {
            id: "obs-3",
            ip: "10.10.0.33", // Matched by short hostname
            hostname: "AP-FLOOR-3.local",
            source: "ICMP",
            seenAt: "2026-12-29T00:00:00Z",
          },
          {
            id: "obs-shadow",
            ip: "10.10.0.99",
            hostname: "rogue-pi",
            mac: "aa:bb:cc:dd:ee:ff",
            source: "ARP",
            seenAt: "2026-12-29T00:00:00Z",
          },
        ],
        links: [
          {
            sourceDeviceId: "obs-1",
            sourceInterfaceId: "if-1",
            targetDeviceId: "obs-2",
            targetInterfaceId: "if-2",
            source: "LLDP",
            seenAt: "2026-12-29T00:00:00Z",
          },
          {
            sourceDeviceId: "obs-2",
            sourceInterfaceId: "if-2",
            targetDeviceId: "obs-shadow",
            targetInterfaceId: "if-s",
            source: "LLDP",
            seenAt: "2026-12-29T00:00:00Z",
          },
        ],
      },
    ];

    const result = reconcileDiscoveryRun(snapshot, batches);

    expect(result.summary).toEqual({
      designedDevices: 4,
      observedDevices: 4,
      matchedDevices: 3,
      missingDevices: 1,
      shadowItDevices: 1,
      matchPct: 75,
      designedLinks: 1,
      observedLinks: 2,
      matchedLinks: 1,
      missingLinks: 0,
      unexpectedLinks: 1,
    });

    expect(result.matchedDevices.find((m) => m.designed.id === "d-core")).toMatchObject({
      matchMethod: "SERIAL",
      drift: ["ipMismatch:10.10.0.1->10.10.0.250"],
    });
    expect(result.matchedDevices.find((m) => m.designed.id === "d-acc")).toMatchObject({
      matchMethod: "IP",
      drift: ["hostnameMismatch:acc-sw-02->renamed-acc-02"],
    });
    expect(result.matchedDevices.find((m) => m.designed.id === "d-ap")).toMatchObject({
      matchMethod: "HOSTNAME",
    });
    expect(result.missingDevices.map((d) => d.id)).toEqual(["d-missing"]);
    expect(result.shadowItDevices.map((d) => d.ip)).toEqual(["10.10.0.99"]);
    expect(result.statusByDeviceId).toEqual({
      "d-core": "MATCHED",
      "d-acc": "MATCHED",
      "d-ap": "MATCHED",
      "d-missing": "MISSING",
    });
  });
});
