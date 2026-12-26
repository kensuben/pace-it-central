import { describe, expect, it } from "vitest";

import {
  linuxInstallCommand,
  linuxMetricsCollectorCommand,
  macosInstallCommand,
  rhelInstallCommand,
  windowsInstallCommand,
} from "@/app/soc/devices/enrollCommands";

describe("enroll commands", () => {
  it("wraps Ubuntu/Debian scripts in a paste-safe heredoc with preflight and verification", () => {
    const apt = linuxInstallCommand("wazuh.example.test", "");
    expect(apt).not.toBeNull();
    expect(apt).toContain("cat <<'PACE_WAZUH_EOF' > /tmp/pace-wazuh-install.sh");
    expect(apt).toContain("set -euo pipefail");
    expect(apt).toContain("ERR");
    expect(apt).toContain("export WAZUH_MANAGER='wazuh.example.test'");
    expect(apt).toContain("getent ahosts");
    expect(apt).toContain("for port in 1515 1514; do");
    expect(apt).toContain("gpg --batch --yes --dearmor -o /usr/share/keyrings/wazuh.gpg");
    expect(apt).toContain("/var/ossec/etc/client.keys");
  });

  it("supports optional agentName and group across OS builders", () => {
    const apt = linuxInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "web-01",
      group: "linux-servers",
    });
    expect(apt).toContain("export WAZUH_AGENT_NAME='web-01'");
    expect(apt).toContain("export WAZUH_AGENT_GROUP='linux-servers'");
    expect(apt).toContain("apt-get install -y wazuh-agent=4.12.0-1");

    const rhel = rhelInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "db-01",
      group: "databases",
    });
    expect(rhel).toContain("cat <<'PACE_WAZUH_EOF' > /tmp/pace-wazuh-install.sh");
    expect(rhel).toContain("set -euo pipefail");
    expect(rhel).toContain("ERR");
    expect(rhel).toContain('"${PKG_MGR}" install -y wazuh-agent-4.12.0-1');
    expect(rhel).toContain("export WAZUH_AGENT_NAME='db-01'");
    expect(rhel).toContain("export WAZUH_AGENT_GROUP='databases'");
    expect(rhel).toContain("for port in 1515 1514; do");
    expect(rhel).toContain("/var/ossec/etc/client.keys");

    const win = windowsInstallCommand("10.1.2.3", "4.9.0", {
      agentName: "win-01",
      group: "workstations",
    });
    expect(win).toContain("WAZUH_MANAGER=10.1.2.3");
    expect(win).toContain("WAZUH_AGENT_NAME=win-01");
    expect(win).toContain("WAZUH_AGENT_GROUP=workstations");
    expect(win).toContain("WindowsBuiltInRole]::Administrator");
    expect(win).toContain("Test-NetConnection -ComputerName '10.1.2.3' -Port $port");
    expect(win).toContain("$proc.ExitCode -ne 0");
    expect(win).toContain("WazuhSvc");
    expect(win).toContain("client.keys");

    const mac = macosInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "mac-01",
      group: "laptops",
    });
    expect(mac).toContain("cat <<'PACE_WAZUH_EOF' > /tmp/pace-wazuh-install.sh");
    expect(mac).toContain("set -euo pipefail");
    expect(mac).toContain("ERR");
    expect(mac).toContain("wazuh-agent-4.12.0-1.${ARCH}.pkg");
    expect(mac).toContain("WAZUH_AGENT_NAME='mac-01'");
    expect(mac).toContain("WAZUH_AGENT_GROUP='laptops'");
    expect(mac).toContain("nc -zw 5");
    expect(mac).toContain("/Library/Ossec/etc/client.keys");
  });

  it("refuses shell metacharacters and incomplete input", () => {
    for (const host of ["", "a;rm -rf /", "$(id)", "a b", "x'y"]) {
      expect(linuxInstallCommand(host, "")).toBeNull();
      expect(rhelInstallCommand(host, "")).toBeNull();
      expect(windowsInstallCommand(host, "4.12.0")).toBeNull();
      expect(macosInstallCommand(host, "4.12.0")).toBeNull();
    }
    expect(linuxInstallCommand("host", "4.9;id")).toBeNull();
    expect(windowsInstallCommand("host", "")).toBeNull();
    expect(macosInstallCommand("host", "")).toBeNull();
    expect(linuxInstallCommand("host", "4.12.0", { agentName: "bad;id" })).toBeNull();
    expect(rhelInstallCommand("host", "4.12.0", { group: "$(whoami)" })).toBeNull();
    expect(windowsInstallCommand("host", "4.12.0", { agentName: "bad;id" })).toBeNull();
    expect(macosInstallCommand("host", "4.12.0", { group: "$(whoami)" })).toBeNull();
  });

  it("provides a paste-safe PACE metrics collector script with prerequisite checks", () => {
    const cmd = linuxMetricsCollectorCommand();
    expect(cmd).toContain("cat <<'PACE_METRICS_EOF' > /tmp/pace-metrics-collector-install.sh");
    expect(cmd).toContain("set -euo pipefail");
    expect(cmd).toContain("ERR");
    expect(cmd).toContain("[ ! -d /var/ossec ] || ! id wazuh >/dev/null 2>&1");
    expect(cmd).toContain("install -d -o root -g wazuh -m 750 /var/ossec/wodles");
    expect(cmd).toContain("metrics-collector.sh");
    expect(cmd).toContain("SOC_METRICS");
  });
});
