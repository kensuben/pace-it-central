import { describe, expect, it } from "vitest";

import {
  linuxInstallCommand,
  linuxMetricsCollectorCommand,
  macosInstallCommand,
  rhelInstallCommand,
  windowsInstallCommand,
} from "@/app/soc/devices/enrollCommands";

describe("enroll commands", () => {
  it("embeds the given manager host", () => {
    expect(linuxInstallCommand("wazuh.example.test", "")).toContain("WAZUH_MANAGER='wazuh.example.test'");
    expect(windowsInstallCommand("10.1.2.3", "4.9.0")).toContain("WAZUH_MANAGER=10.1.2.3");
  });

  it("supports optional agentName and group across OS builders", () => {
    const apt = linuxInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "web-01",
      group: "linux-servers",
    });
    expect(apt).toContain("WAZUH_AGENT_NAME='web-01'");
    expect(apt).toContain("WAZUH_AGENT_GROUP='linux-servers'");
    expect(apt).toContain("wazuh-agent=4.12.0-1");

    const rhel = rhelInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "db-01",
      group: "databases",
    });
    expect(rhel).toContain("yum install -y wazuh-agent-4.12.0-1");
    expect(rhel).toContain("WAZUH_AGENT_NAME='db-01'");

    const win = windowsInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "win-01",
      group: "workstations",
    });
    expect(win).toContain("WAZUH_AGENT_NAME=win-01");
    expect(win).toContain("WAZUH_AGENT_GROUP=workstations");

    const mac = macosInstallCommand("wazuh.pace.edu.vn", "4.12.0", {
      agentName: "mac-01",
      group: "laptops",
    });
    expect(mac).toContain("wazuh-agent-4.12.0-1.arm64.pkg");
    expect(mac).toContain("WAZUH_AGENT_NAME='mac-01'");
  });

  it("refuses shell metacharacters and incomplete input", () => {
    for (const host of ["", "a;rm -rf /", "$(id)", "a b", "x'y"]) {
      expect(linuxInstallCommand(host, "")).toBeNull();
      expect(rhelInstallCommand(host, "")).toBeNull();
    }
    expect(linuxInstallCommand("host", "4.9;id")).toBeNull();
    expect(windowsInstallCommand("host", "")).toBeNull();
    expect(macosInstallCommand("host", "")).toBeNull();
    expect(linuxInstallCommand("host", "4.12.0", { agentName: "bad;id" })).toBeNull();
    expect(rhelInstallCommand("host", "4.12.0", { group: "$(whoami)" })).toBeNull();
  });

  it("provides the PACE metrics collector setup command", () => {
    const cmd = linuxMetricsCollectorCommand();
    expect(cmd).toContain("metrics-collector.sh");
    expect(cmd).toContain("SOC_METRICS");
  });
});
