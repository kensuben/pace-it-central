import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "../../../infra/wazuh", file), "utf8");

/** The threshold patterns are PCRE2, but use only syntax that JavaScript reads identically. */
function patterns(level: number) {
  const rules = [...read("soc_metrics_rules.xml").matchAll(/<rule id="\d+" level="(\d+)">([\s\S]*?)<\/rule>/g)];
  return rules
    .filter((rule) => Number(rule[1]) === level)
    .map((rule) => {
      const field = /<field name="[^"]+" type="pcre2">([^<]+)<\/field>/.exec(rule[2]);
      expect(field).not.toBeNull();
      return new RegExp(field![1]);
    });
}

describe("Wazuh metric thresholds", () => {
  // Wazuh renders JSON floats with six decimals.
  const values = ["8", "9", "8.500000", "9.9", "79.9", "80", "89.500000", "94.9", "95", "99.9", "100", "100.000000"];

  it.each([
    [10, ["80", "89.500000", "94.9"]],
    [14, ["95", "99.9", "100", "100.000000"]],
  ])("level %i matches only its own band", (level, expected) => {
    const found = patterns(level);
    expect(found).toHaveLength(3);
    for (const pattern of found) expect(values.filter((value) => pattern.test(value))).toEqual(expected);
  });
});

describe("custom security rules", () => {
  it.each([
    ["100300", "T1110"],
    ["100401", "T1078"],
    ["100500", "T1136"],
    ["100501", "T1098"],
    ["100502", "T1548.003"],
  ])("rule %s is tagged %s", (id, technique) => {
    const rule = new RegExp(`<rule id="${id}"[\\s\\S]*?</rule>`).exec(read("soc-custom-rules.xml"));
    expect(rule?.[0]).toContain(`<id>${technique}</id>`);
  });
});
