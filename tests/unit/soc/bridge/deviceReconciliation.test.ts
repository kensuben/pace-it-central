import { describe, expect, it, vi } from "vitest";

import {
  computeSuggestedMatches,
  findShadowItAgents,
  macsFromNotes,
  normalizeMac,
} from "@/server/soc/deviceReconciliationService";

vi.mock("@/server/db/client", () => ({ getPrismaClient: () => ({}) }));

const device = (id: string, hostname: string, managementIp: string | null = null, macAddresses: string[] = []) => ({
  id,
  hostname,
  managementIp,
  macAddresses,
});
const agent = (id: string, name: string, ip: string | null = null, macAddresses: string[] = []) => ({
  id,
  name,
  ip,
  macAddresses,
});
const pairs = (matches: ReturnType<typeof computeSuggestedMatches>) =>
  matches.map((m) => [m.deviceInstanceId, m.wazuhAgentId, m.matchMethod]);

describe("computeSuggestedMatches", () => {
  it("prefers MAC over IP over hostname", () => {
    const devices = [device("d1", "web01", "10.0.0.1", ["AA:BB:CC:DD:EE:01"])];
    const byHost = agent("001", "web01");
    const byIp = agent("002", "other", "10.0.0.1");
    const byMac = agent("003", "another", "10.0.0.9", ["aa-bb-cc-dd-ee-01"]);
    expect(pairs(computeSuggestedMatches(devices, [byHost, byIp, byMac], []))).toEqual([["d1", "003", "MAC"]]);
    expect(pairs(computeSuggestedMatches(devices, [byHost, byIp], []))).toEqual([["d1", "002", "IP"]]);
    expect(pairs(computeSuggestedMatches(devices, [byHost], []))).toEqual([["d1", "001", "HOSTNAME"]]);
  });

  it("matches hostnames ignoring case and domain suffix", () => {
    const matches = computeSuggestedMatches([device("d1", "SRV-DB")], [agent("001", "srv-db.corp.example")], []);
    expect(pairs(matches)).toEqual([["d1", "001", "HOSTNAME"]]);
  });

  it("never links a device or agent twice", () => {
    const devices = [device("d1", "a", "10.0.0.1"), device("d2", "shared")];
    const agents = [agent("001", "shared", "10.0.0.1"), agent("002", "a")];
    const matches = computeSuggestedMatches(devices, agents, []);
    expect(pairs(matches)).toEqual([["d1", "001", "IP"]]);
  });

  it("skips ambiguous values instead of guessing", () => {
    expect(computeSuggestedMatches([device("d1", "pc"), device("d2", "PC")], [agent("001", "pc")], [])).toEqual([]);
    expect(computeSuggestedMatches([device("d1", "pc")], [agent("001", "pc"), agent("002", "pc")], [])).toEqual([]);
  });

  it("skips already linked devices and agents", () => {
    const devices = [device("d1", "a"), device("d2", "b")];
    const agents = [agent("001", "a"), agent("002", "b")];
    expect(computeSuggestedMatches(devices, agents, [{ deviceInstanceId: "d1", wazuhAgentId: "002" }])).toEqual([]);
  });

  it("ignores placeholder addresses", () => {
    const devices = [device("d1", "x", "127.0.0.1")];
    expect(computeSuggestedMatches(devices, [agent("001", "y", "127.0.0.1"), agent("002", "z", "any")], [])).toEqual([]);
  });
});

describe("findShadowItAgents", () => {
  it("returns only unlinked agents unknown to the Twin", () => {
    const devices = [device("d1", "known"), device("d2", "other", "10.0.0.2")];
    const agents = [agent("001", "known"), agent("002", "rogue", "10.0.0.50"), agent("003", "linked-elsewhere")];
    const shadow = findShadowItAgents(devices, agents, [{ deviceInstanceId: "d2", wazuhAgentId: "003" }]);
    expect(shadow.map((a) => a.id)).toEqual(["002"]);
  });
});

describe("MAC handling", () => {
  it("normalizes separators and case, rejecting junk", () => {
    expect(normalizeMac("AA-BB-CC-DD-EE-FF")).toBe("aa:bb:cc:dd:ee:ff");
    expect(normalizeMac("aabb.ccdd.eeff")).toBe("aa:bb:cc:dd:ee:ff");
    expect(normalizeMac("00:00:00:00:00:00")).toBeNull();
    expect(normalizeMac("AA:BB:CC")).toBeNull();
  });

  it("reads only labelled MACs from notes", () => {
    expect(macsFromNotes("MAC: AA:BB:CC:DD:EE:01; uplink to 11:22:33:44:55:66")).toEqual(["AA:BB:CC:DD:EE:01"]);
  });
});
