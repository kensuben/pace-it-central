import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { buildReport } from "@/app/soc/reports/report-builders";
import { parseRuleForm, ruleToForm } from "@/app/soc/rules/rule-form";
import {
  flowPath,
  highlighted,
  OUTCOME_KEYS,
  outcomeHref,
  strokeFor,
  type FlowLink,
} from "@/components/soc/flow-layout";
import {
  backoffDelay,
  buildQuery,
  coveredTactics,
  cpuPercent,
  mitreTechniqueUrl,
  toCsv,
  toTrendSeries,
} from "@/components/soc/soc-utils";

describe("alert flow layout", () => {
  const links: FlowLink[] = [
    { sourceId: "a", outcome: "NEEDS_YOU", count: 2 },
    { sourceId: "b", outcome: "EXCLUDED", count: 5 },
  ];

  it("has all nine outcomes and scales strokes by volume", () => {
    expect(OUTCOME_KEYS).toHaveLength(9);
    expect(strokeFor(0, 10)).toBe(0);
    expect(strokeFor(1, 100_000)).toBe(1.5);
    expect(strokeFor(10, 10)).toBeGreaterThan(strokeFor(5, 10));
    expect(flowPath(0, 0, 10, 20)).toBe("M 0 0 C 5 0, 5 20, 10 20");
  });

  it("lights only the connected ribbons", () => {
    expect(highlighted(null, links)).toBeNull();
    expect([
      ...highlighted({ kind: "source", id: "a" }, links)!.outcomes,
    ]).toEqual(["NEEDS_YOU"]);
    expect([
      ...highlighted({ kind: "outcome", id: "EXCLUDED" }, links)!.sources,
    ]).toEqual(["b"]);
  });

  it("links outcomes to pre-filtered pages", () => {
    expect(outcomeHref("NEEDS_YOU", "today")).toBe(
      "/soc/cases?status=NEEDS_APPROVAL",
    );
    expect(outcomeHref("EXCLUDED", "today")).toBe("/soc/alerts?timeRange=24h");
  });
});

describe("SOC UI helpers", () => {
  it("backs off from 2s to a 30s cap", () => {
    expect([0, 1, 2, 3, 4, 20].map(backoffDelay)).toEqual([
      2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
  });

  it("computes CPU usage from counter deltas only", () => {
    const next = { idleSeconds: 175, totalSeconds: 200 };
    expect(cpuPercent(null, next)).toBeNull();
    expect(cpuPercent({ idleSeconds: 100, totalSeconds: 100 }, next)).toBe(25);
    expect(cpuPercent(next, next)).toBeNull();
  });

  it("neutralises spreadsheet formulas in CSV exports", () => {
    expect(toCsv(["a"], [["=1+1"], ['say "hi"']])).toBe(
      'a\r\n"\'=1+1"\r\n"say ""hi"""',
    );
  });

  it("builds queries, trends, coverage and safe MITRE links", () => {
    expect(buildQuery({ a: "all", b: "", c: 0 })).toBe("?c=0");
    expect(
      toTrendSeries([
        { date: "2026-12-24T00:00:00Z", critical: 1, high: 2, medium: 3 },
      ]),
    ).toEqual([{ date: "12-24", critical: 3, warning: 3, info: 0 }]);
    expect(coveredTactics(["", " ", null, "Execution"]).size).toBe(1);
    expect(mitreTechniqueUrl("T1110.001")).toBe(
      "https://attack.mitre.org/techniques/T1110/001/",
    );
    expect(mitreTechniqueUrl("javascript:alert(1)")).toBeNull();
  });

  it("converts the rule form to an API body", () => {
    const body = parseRuleForm({
      ...ruleToForm(),
      wazuhRuleIds: "5710, 5712\n",
      mitreTactic: " ",
    });
    expect(body.wazuhRuleIds).toEqual(["5710", "5712"]);
    expect(body.mitreTactic).toBeNull();
  });

  it("ships a valid offline world atlas", () => {
    const atlas = JSON.parse(
      readFileSync("public/data/countries-110m.json", "utf8"),
    ) as {
      type: string;
      objects: { countries: { geometries: unknown[] } };
    };
    expect(atlas.type).toBe("Topology");
    expect(atlas.objects.countries.geometries.length).toBeGreaterThan(170);
  });
});

describe("report builders", () => {
  afterEach(() => vi.unstubAllGlobals());

  const respond = (data: unknown) => {
    const fetchMock = vi.fn(
      async (url: string) =>
        new Response(JSON.stringify({ data, meta: { url } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("passes the requested date range to the API", async () => {
    const fetchMock = respond({ available: true, alerts: [], total: 0 });
    const report = await buildReport("alerts", "30d", Date.UTC(2026, 11, 24));
    expect(String(fetchMock.mock.calls[0]![0])).toContain("timeRange=30d");
    expect(report.filename).toBe("soc-alerts-30d-2026-12-24.csv");
  });

  it("filters cases to the window", async () => {
    const now = Date.UTC(2026, 11, 24);
    const row = (days: number) => ({
      caseNumber: days,
      createdAt: new Date(now - days * 86_400_000).toISOString(),
      assignedTo: null,
      _count: { alerts: 0 },
    });
    respond([row(1), row(10)]);
    expect((await buildReport("cases", "7d", now)).rows).toHaveLength(1);
  });

  it("refuses to export from an unavailable source", async () => {
    respond({
      available: false,
      message: "Wazuh is not configured.",
      agents: [],
    });
    await expect(buildReport("agents", "7d")).rejects.toThrow(
      "Wazuh is not configured.",
    );
  });
});
