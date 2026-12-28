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

describe("bundled Wazuh deployment stack", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const readRepo = (rel: string) => readFileSync(path.join(repoRoot, rel), "utf8");
  const normalizeEol = (text: string) => text.replace(/\r\n/g, "\n");

  it.each([
    ["infra/wazuh/soc_metrics_decoder.xml", "deploy/wazuh/decoders/soc_metrics_decoder.xml"],
    ["infra/wazuh/soc_metrics_rules.xml", "deploy/wazuh/rules/soc_metrics_rules.xml"],
    ["infra/wazuh/soc-custom-rules.xml", "deploy/wazuh/rules/soc-custom-rules.xml"],
  ])("keeps %s synced with %s", (src, dst) => {
    expect(normalizeEol(readRepo(dst))).toBe(normalizeEol(readRepo(src)));
  });

  it("pins Wazuh 4.12.0, loopback-binds API/Indexer, shares backend network, and mounts rules + TLS certs", () => {
    const compose = readRepo("deploy/compose.wazuh.yaml");
    expect(compose).toContain("wazuh/wazuh-indexer:4.12.0");
    expect(compose).toContain("wazuh/wazuh-manager:4.12.0");
    expect(compose).toContain('127.0.0.1:${WAZUH_INDEXER_PORT:-9200}:9200');
    expect(compose).toContain('127.0.0.1:${WAZUH_API_PORT:-55000}:55000/tcp');
    expect(compose).toContain("name: pace-digitaltwin_backend");
    expect(compose).toContain("/wazuh-config-mount/api/configuration/ssl/server.crt:ro");
    expect(compose).toContain("/wazuh-config-mount/api/configuration/ssl/server.key:ro");
    expect(compose).toContain("/wazuh-config-mount/etc/decoders/soc_metrics_decoder.xml:ro");
    expect(compose).toContain("/wazuh-config-mount/etc/rules/soc_metrics_rules.xml:ro");
    expect(compose).toContain("/wazuh-config-mount/etc/rules/soc-custom-rules.xml:ro");
    expect(compose).toContain("/entrypoint-scripts/10-pace-perms.sh:ro");
  });

  it.each([
    "deploy/scripts/deploy-wazuh.sh",
    "deploy/wazuh/config/fix-perms.sh",
  ])("uses LF line endings and strict mode in %s", (scriptPath) => {
    const script = readRepo(scriptPath);
    expect(script).not.toContain("\r\n");
    expect(script).toContain("set -euo pipefail");
  });

  it("streams generated Wazuh certs via tar without writable bind mount", () => {
    const script = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(script).toContain("tar -C /certificates -cf - .");
    expect(script).toContain('tar --no-same-owner -xf - -C "${certs_dir}"');
    expect(script).not.toContain('${certs_dir}:/certificates/');
    expect(script).toContain("root-ca-manager.pem");
  });

  it("sets bundled JDK path when invoking Wazuh Indexer hash.sh", () => {
    const script = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(script).toContain("JAVA_HOME=/usr/share/wazuh-indexer/jdk");
    expect(script).toContain("OPENSEARCH_JAVA_HOME=/usr/share/wazuh-indexer/jdk");
    expect(script).toContain('PATH="/usr/share/wazuh-indexer/jdk/bin:${PATH}"');
    expect(script).toContain("grep -E '^[$]2[aby][$]'");
    expect(script).not.toContain('"^\\$2[aby]\\$"');
  });

  it("configures Wazuh Indexer ISM retention policy with --apply-retention flag", () => {
    const script = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(script).toContain('policy_id="pace-alerts-retention"');
    expect(script).toContain("--apply-retention");
    expect(script).toContain("WAZUH_RETENTION_DAYS");
    expect(script).toContain("/_plugins/_ism/policies/");
    expect(script).toContain("/_plugins/_ism/add/wazuh-alerts-*");
  });
});
