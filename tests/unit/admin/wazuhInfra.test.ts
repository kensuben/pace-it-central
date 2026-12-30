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

  it("pins Wazuh 5.0.0, loopback-binds API/Indexer, exposes 1517, uses secrets and v5 volumes", () => {
    const compose = readRepo("deploy/compose.wazuh.yaml");
    expect(compose).toContain("wazuh/wazuh-indexer:5.0.0");
    expect(compose).toContain("wazuh/wazuh-manager:5.0.0");
    expect(compose).toContain("${WAZUH_INDEXER_JAVA_OPTS:--Xms3g -Xmx3g}");
    expect(compose).toContain('127.0.0.1:${WAZUH_INDEXER_PORT:-9200}:9200');
    expect(compose).toContain('127.0.0.1:${WAZUH_API_PORT:-55000}:55000/tcp');
    expect(compose).toContain("${WAZUH_AGENT_BIND_ADDRESS:-0.0.0.0}:1517:1517/tcp");
    expect(compose).toContain("target: wazuh-credentials");
    expect(compose).toContain("name: pace-digitaltwin_backend");
    expect(compose).toContain("/etc/wazuh-manager/certs/remoted.pem:ro");
    expect(compose).toContain("/etc/wazuh-manager/certs/apid.pem:ro");
    expect(compose).toContain("/var/wazuh-manager/data");
    expect(compose).toContain("wazuh_indexer_v5_data:/var/lib/wazuh-indexer");
    expect(compose).toContain("/var/wazuh-manager/bin/wazuh-manager-control");
  });

  it.each([
    "deploy/scripts/deploy-wazuh.sh",
    "deploy/wazuh/config/fix-perms.sh",
  ])("uses LF line endings and strict mode in %s", (scriptPath) => {
    const script = readRepo(scriptPath);
    expect(script).not.toContain("\r\n");
    expect(script).toContain("set -euo pipefail");
  });

  it("uses Wazuh 5.0 cert tool, password policy, --reset-v4, and secrets generation", () => {
    const script = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(script).toContain("wazuh-certs-tool-5.0.0.sh");
    expect(script).toContain("validate_wazuh_v5_password");
    expect(script).toContain("--reset-v4");
    expect(script).toContain("--force-credentials");
    expect(script).toContain("wazuh.manager-remoted.pem");
    expect(script).toContain("wazuh.manager-apid.pem");
    expect(script).toContain("indexer.env");
    expect(script).toContain("manager.env");
    expect(script).toContain("/proc/self/uid_map");
    expect(script).toContain("/proc/self/gid_map");
    expect(script).toContain('chown "${host_root_uid}:${host_wazuh_gid}"');
    expect(script).toContain('chown "${host_root_uid}:${host_root_gid}"');
  });

  it("keeps Wazuh's 90-day findings policy and verifies it with --apply-retention", () => {
    const script = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(script).toContain('old_policy="pace-alerts-retention"');
    expect(script).toContain("stream-findings-policy");
    expect(script).toContain("--apply-retention");
    expect(script).toContain("/_plugins/_ism/change_policy/");
    expect(script).toContain("/_plugins/_ism/explain/");
    expect(script).not.toContain("WAZUH_RETENTION_DAYS");
  });

  it("ships Wazuh 5.0 Sigma YAML custom detection rules", () => {
    const sigma = readRepo("deploy/wazuh/rules-v5/pace-sigma-rules.yml");
    const rules = sigma.split(/^---$/m).slice(1);
    expect(rules).toHaveLength(9);
    for (const rule of rules) for (const key of ["metadata:", "id:", "status:", "level:", "logsource:", "detection:"]) {
      expect(rule).toMatch(new RegExp(`^${key}`, "m"));
    }
    for (const id of ["T1078.003", "T1548.003", "T1098.004", "T1136.001", "T1098.007", "T1685.005", "T1685"]) {
      expect(sigma).toContain(id);
    }
    expect(rules[0]).toContain("level: informational");
  });

  it("ships hardened production backup and restore scripts with SHA256 verification and no eval", () => {
    const backup = readRepo("deploy/scripts/backup.sh");
    expect(backup).not.toContain("\r\n");
    expect(backup).toContain("set -euo pipefail");
    expect(backup).toContain("umask 077");
    expect(backup).toContain("pg_dump");
    expect(backup).toContain("sha256sum");
    expect(backup).toContain("BACKUP_RETENTION_DAYS");
    expect(backup).toContain("--install-cron");
    expect(backup).toContain("/etc/cron.d/pace-it-central-backup");
    expect(backup).not.toMatch(/^\s*(eval|source)\s+/m);

    const deployWazuh = readRepo("deploy/scripts/deploy-wazuh.sh");
    expect(deployWazuh).toContain("WAZUH_INDEXER_JAVA_OPTS");
    expect(deployWazuh).toContain("-Xms3g -Xmx3g");

    const restore = readRepo("deploy/scripts/restore.sh");
    expect(restore).not.toContain("\r\n");
    expect(restore).toContain("set -euo pipefail");
    expect(restore).toContain('pg_restore -U "${pg_user}" -d "${pg_db}" --clean --if-exists --no-owner --no-privileges');
    expect(restore).toContain("sha256sum -c");
    expect(restore).toContain("--yes");
    expect(restore).not.toMatch(/^\s*(eval|source)\s+/m);
  });
});
