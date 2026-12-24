import { describe, expect, it } from "vitest";

import {
  buildQuery, canEditItam, canEditTickets, countdownLabel, daysUntil, expiryState, flattenTree,
  humanize, safeExternalUrl, seatUsagePercent, toPayload,
} from "./format";

const now = new Date("2026-12-24T15:00:00Z");

describe("ITAM UI helpers", () => {
  it("applies role permissions", () => {
    expect([canEditItam("SOC_ANALYST"), canEditTickets("SOC_ANALYST"), canEditTickets("VIEWER"), canEditItam(undefined)])
      .toEqual([false, true, false, false]);
  });

  it("classifies expiry on UTC calendar days with a 60 day window", () => {
    expect(daysUntil("2026-12-24T00:00:00.000Z", now)).toBe(0);
    expect(expiryState("2026-12-24", now)).toBe("expiring");
    expect(expiryState("2026-12-23", now)).toBe("expired");
    expect(expiryState("2027-02-22", now)).toBe("expiring");
    expect(expiryState("2027-02-23", now)).toBe("active");
    expect(expiryState(null, now)).toBe("none");
    expect(countdownLabel("2026-12-23", now)).toBe("Expired 1 day ago");
  });

  it("builds queries and API payloads", () => {
    expect(buildQuery({ search: "a&b", status: "", unassignedOnly: false, page: 2 })).toBe("?search=a%26b&page=2");
    expect(buildQuery({})).toBe("");
    expect(toPayload({ name: " x ", notes: " ", cost: "0", key: "" }, { numeric: ["cost"], omitBlank: ["key"] }))
      .toEqual({ name: "x", notes: null, cost: 0 });
  });

  it("formats labels and bounds seat usage", () => {
    expect([humanize("IN_PROGRESS"), humanize("SOC_AI"), humanize("GLPI")]).toEqual(["In progress", "SOC AI", "GLPI"]);
    expect([seatUsagePercent(5, 10), seatUsagePercent(12, 10), seatUsagePercent(0, 0)]).toEqual([50, 100, 0]);
  });

  it("only links http(s) URLs", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl("https://glpi.example.com/t/1")).toBe("https://glpi.example.com/t/1");
  });

  it("flattens the organization tree depth-first", () => {
    type Node = { id: string; children: Node[] };
    const tree: Node[] = [{ id: "a", children: [{ id: "b", children: [] }] }, { id: "c", children: [] }];
    expect(flattenTree(tree).map(({ node, depth }) => `${node.id}${depth}`)).toEqual(["a0", "b1", "c0"]);
  });
});
