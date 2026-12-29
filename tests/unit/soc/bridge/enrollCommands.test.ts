import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  isValidEnrollmentToken,
  isValidGpgFingerprint,
  isWazuhV5Version,
  linuxInstallCommand,
  linuxMetricsCollectorCommand,
  macosInstallCommand,
  macosMetricsCollectorCommand,
  METRICS_COLLECTOR_SCRIPT,
  rhelInstallCommand,
  WAZUH_OFFICIAL_GPG_FPR,
  windowsInstallCommand,
  windowsMetricsCollectorCommand,
} from "@/app/soc/devices/enrollCommands";

describe("enroll commands", () => {
  it("generates hardened Wazuh 5.0 Debian/Ubuntu scripts with TCP 1517, GPG fingerprint check, and interactive token prompt", () => {
    const apt = linuxInstallCommand("wazuh.pace.edu.vn", "5.0.0", { agentName: "web-01" });
    expect(apt).not.toBeNull();
    expect(apt).toContain("set -Eeuo pipefail");
    expect(apt).toContain("umask 077");
    expect(apt).toContain("https://packages.wazuh.com/production/5.x/apt/");
    expect(apt).toContain("for port in 1517; do");
    expect(apt).toContain(`WAZUH_GPG_FPR='${WAZUH_OFFICIAL_GPG_FPR}'`);
    expect(apt).toContain("apt-mark hold wazuh-agent");
    expect(apt).toContain("status='connected'");
    expect(apt).toContain('read -rsp "Wazuh 5.0 enrollment token:');
    expect(apt).toContain("WAZUH_AGENT_NAME='web-01'");
    expect(apt).toContain("apt-get install -y wazuh-agent=5.0.0-1");
  });

  it("embeds validated enrollment tokens and group assignment across 5.0 OS builders and preserves hardened 4.x builders", () => {
    const token = "eyJ2ZXIiOjEsImFkZHIiOiJ3YXp1aCJ9.signature_ok";
    const apt5 = linuxInstallCommand("192.168.250.20", "5.0.0", {
      agentName: "web-01",
      group: "ub-server",
      enrollmentToken: token,
    });
    expect(apt5).toContain(`WAZUH_ENROLLMENT_TOKEN='${token}'`);
    expect(apt5).toContain("export WAZUH_AGENT_GROUP='ub-server'");
    expect(apt5).toContain("WAZUH_AGENT_GROUP='ub-server'");
    expect(apt5).toContain('if [ "$(id -u)" -eq 0 ]; then bash /tmp/pace-wazuh-install.sh; else sudo bash /tmp/pace-wazuh-install.sh; fi');
    expect(apt5).not.toContain("read -rsp");

    const rhel5 = rhelInstallCommand("192.168.250.20", "5.0.0", {
      agentName: "db-01",
      group: "ub-server",
      enrollmentToken: token,
    });
    expect(rhel5).toContain("https://packages.wazuh.com/production/5.x/yum/");
    expect(rhel5).toContain("for port in 1517; do");
    expect(rhel5).toContain(`WAZUH_ENROLLMENT_TOKEN='${token}'`);
    expect(rhel5).toContain("export WAZUH_AGENT_GROUP='ub-server'");
    expect(rhel5).toContain("WAZUH_AGENT_GROUP='ub-server'");

    const win5 = windowsInstallCommand("192.168.250.20", "5.0.0", {
      agentName: "win-01",
      group: "ub-server",
      enrollmentToken: token,
    });
    expect(win5).toContain("https://packages.wazuh.com/production/5.x/windows/wazuh-agent-5.0.0.msi");
    expect(win5).toContain("@(1517)");
    expect(win5).toContain("WAZUH_ENROLLMENT_TOKEN");
    expect(win5).toContain("WAZUH_AGENT_GROUP=ub-server");

    const mac5 = macosInstallCommand("192.168.250.20", "5.0.0", {
      agentName: "mac-01",
      group: "ub-server",
      enrollmentToken: token,
    });
    expect(mac5).toContain("https://packages.wazuh.com/production/5.x/macos/wazuh-agent-5.0.0.${ARCH}.pkg");
    expect(mac5).toContain("for port in 1517; do");
    expect(mac5).toContain("WAZUH_AGENT_GROUP='ub-server'");
    expect(mac5).toContain("status='connected'");

    // Legacy 4.x compatibility
    const apt4 = linuxInstallCommand("192.168.250.20", "4.14.12", {
      agentName: "legacy-01",
      group: "ub-server",
    });
    expect(apt4).toContain("https://packages.wazuh.com/4.x/apt/");
    expect(apt4).toContain("for port in 1515 1514; do");
    expect(apt4).toContain("WAZUH_AGENT_GROUP='ub-server'");
    expect(apt4).toContain("apt-mark hold wazuh-agent");
  });

  it("refuses shell metacharacters, invalid fingerprints, invalid tokens, and incomplete input", () => {
    for (const host of ["", "a;rm -rf /", "$(id)", "a b", "x'y"]) {
      expect(linuxInstallCommand(host, "5.0.0")).toBeNull();
      expect(rhelInstallCommand(host, "5.0.0")).toBeNull();
      expect(windowsInstallCommand(host, "5.0.0")).toBeNull();
      expect(macosInstallCommand(host, "5.0.0")).toBeNull();
    }
    expect(linuxInstallCommand("host", "5.0;id")).toBeNull();
    expect(windowsInstallCommand("host", "")).toBeNull();
    expect(macosInstallCommand("host", "")).toBeNull();
    expect(linuxInstallCommand("host", "5.0.0", { agentName: "bad;id" })).toBeNull();
    expect(rhelInstallCommand("host", "4.14.12", { group: "$(whoami)" })).toBeNull();
    expect(linuxInstallCommand("host", "5.0.0", { enrollmentToken: "bad;rm -rf /" })).toBeNull();
    expect(linuxInstallCommand("host", "5.0.0", { gpgFingerprint: "NOT-A-FINGERPRINT" })).toBeNull();
    expect(isValidEnrollmentToken("short")).toBe(false);
    expect(isValidGpgFingerprint(WAZUH_OFFICIAL_GPG_FPR)).toBe(true);
    expect(isWazuhV5Version("5.0.0")).toBe(true);
    expect(isWazuhV5Version("4.14.12")).toBe(false);
  });

  it("embeds metrics-collector.sh byte-for-byte with strict HTTPS curl args and no -k/--insecure", () => {
    const filePath = path.resolve(process.cwd(), "infra/wazuh/metrics-collector.sh");
    const diskScript = readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    expect(METRICS_COLLECTOR_SCRIPT).toBe(diskScript);
    expect(diskScript).toContain("--proto '=https' --proto-redir '=https' --tlsv1.2");
    expect(diskScript).toContain("PACE_METRICS_DISK_PATHS");
    expect(diskScript).toContain("/var/lib/docker");
    expect(diskScript).not.toMatch(/(^|\s)-k(\s|$)/);
    expect(diskScript).not.toContain("--insecure");
  });

  it("provides a hardened paste-safe PACE metrics collector script with embedded collector, systemd sandboxing, and interactive token prompt", () => {
    const cmd = linuxMetricsCollectorCommand();
    expect(cmd).not.toBeNull();
    expect(cmd).toContain("cat <<'PACE_METRICS_EOF' > /tmp/pace-metrics-collector-install.sh");
    expect(cmd).toContain("set -Eeuo pipefail");
    expect(cmd).toContain("umask 077");
    expect(cmd).toContain("[ -d /var/ossec ] && id wazuh >/dev/null 2>&1");
    expect(cmd).toContain("install -d -o root -g wazuh -m 750 /var/ossec/wodles");
    expect(cmd).toContain("cat << 'PACE_COLLECTOR_SCRIPT_EOF' > \"$WORK/metrics-collector.sh\"");
    expect(cmd).not.toContain("raw.githubusercontent.com");
    expect(cmd).toContain("SOC_METRICS");

    const direct = linuxMetricsCollectorCommand({
      ingestUrl: "https://itcentral.pace.edu.vn/api/soc/metrics/ingest",
      ingestToken: "0123456789abcdef0123456789abcdef",
    });
    expect(direct).not.toBeNull();
    expect(direct).not.toContain("raw.githubusercontent.com");
    expect(direct).toContain("PACE_METRICS_URL=https://itcentral.pace.edu.vn/api/soc/metrics/ingest");
    expect(direct).toContain("PACE_METRICS_TOKEN=0123456789abcdef0123456789abcdef");
    expect(direct).toContain("/etc/pace-metrics.env");
    expect(direct).toContain("pace-metrics.timer");
    expect(direct).toContain("User=wazuh");
    expect(direct).toContain("Group=wazuh");
    expect(direct).toContain("NoNewPrivileges=yes");
    expect(direct).toContain("ProtectSystem=strict");
    expect(direct).toContain("ProtectHome=yes");
    expect(direct).toContain("PrivateTmp=yes");
    expect(direct).toContain("PrivateDevices=yes");
    expect(direct).toContain("ProtectKernelTunables=yes");
    expect(direct).toContain("ProtectKernelModules=yes");
    expect(direct).toContain("ProtectControlGroups=yes");
    expect(direct).toContain("RestrictSUIDSGID=yes");
    expect(direct).toContain("LockPersonality=yes");
    expect(direct).toContain("CapabilityBoundingSet=");
    expect(direct).toContain("RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX");
    expect(direct).toContain("ReadOnlyPaths=/var/ossec/etc/client.keys /etc/pace-metrics.env");
    expect(direct).toContain("su -s /bin/bash wazuh -c 'PACE_METRICS_STRICT=1 /var/ossec/wodles/metrics-collector.sh'");
    expect(direct).toContain("systemctl start pace-metrics.service");
    expect(direct).toContain("journalctl -u pace-metrics.service -n 20 --no-pager");

    const interactive = linuxMetricsCollectorCommand({
      ingestUrl: "https://itcentral.pace.edu.vn/api/soc/metrics/ingest",
    });
    expect(interactive).not.toBeNull();
    expect(interactive).not.toContain("raw.githubusercontent.com");
    expect(interactive).toContain("PACE_METRICS_TOKEN_FILE");
    expect(interactive).toContain('read -rsp "PACE metrics ingest token: " PACE_METRICS_TOKEN </dev/tty; echo');
    expect(interactive).toContain("printf 'PACE_METRICS_URL=%s\\nPACE_METRICS_TOKEN=%s\\n'");
    expect(interactive).toContain("unset PACE_METRICS_TOKEN");
    expect(interactive).toContain("User=wazuh");
    expect(interactive).toContain("su -s /bin/bash wazuh");

    expect(
      linuxMetricsCollectorCommand({
        ingestUrl: "https://bad;rm -rf /",
        ingestToken: "0123456789abcdef0123456789abcdef",
      }),
    ).toBeNull();
    expect(
      linuxMetricsCollectorCommand({
        ingestUrl: "https://itcentral.pace.edu.vn/api/soc/metrics/ingest",
        ingestToken: "bad;id",
      }),
    ).toBeNull();
  });

  it("generates validated Windows PowerShell and macOS launchd direct metrics collectors with ACL/TLS hardening and interactive prompts", () => {
    const opts = {
      ingestUrl: "https://itcentral.pace.edu.vn/api/soc/metrics/ingest",
      ingestToken: "0123456789abcdef0123456789abcdef",
    };

    const win = windowsMetricsCollectorCommand(opts);
    expect(win).not.toBeNull();
    expect(win).toContain("pace-metrics.ps1");
    expect(win).toContain("PACE-Host-Metrics");
    expect(win).toContain("Win32_OperatingSystem");
    expect(win).toContain("Win32_LogicalDisk");
    expect(win).toContain("-Strict");
    expect(win).toContain(opts.ingestUrl);
    expect(win).toContain('icacls $scriptPath /inheritance:r /grant:r "SYSTEM:(RX)" "Administrators:(F)"');
    expect(win).not.toContain("Read-Host");

    const winInteractive = windowsMetricsCollectorCommand({ ingestUrl: opts.ingestUrl });
    expect(winInteractive).not.toBeNull();
    expect(winInteractive).toContain('Read-Host -Prompt "PACE metrics ingest token" -AsSecureString');
    expect(winInteractive).toContain('icacls $scriptPath /inheritance:r /grant:r "SYSTEM:(RX)" "Administrators:(F)"');
    expect(winInteractive).not.toContain(opts.ingestToken);

    expect(windowsMetricsCollectorCommand()).toBeNull();
    expect(windowsMetricsCollectorCommand({ ...opts, ingestUrl: "https://bad;calc" })).toBeNull();
    expect(windowsMetricsCollectorCommand({ ...opts, ingestToken: "bad;id" })).toBeNull();

    const mac = macosMetricsCollectorCommand(opts);
    expect(mac).not.toBeNull();
    expect(mac).toContain("cat <<'PACE_METRICS_MAC_EOF' > /tmp/pace-metrics-collector-macos.sh");
    expect(mac).toContain("/Library/Ossec/wodles/metrics-collector.sh");
    expect(mac).toContain("vn.edu.pace.metrics.plist");
    expect(mac).toContain("PACE_METRICS_STRICT=1");
    expect(mac).toContain("--proto '=https' --proto-redir '=https' --tlsv1.2");
    expect(mac).toContain(opts.ingestUrl);
    expect(mac).not.toContain("read -rsp");

    const macInteractive = macosMetricsCollectorCommand({ ingestUrl: opts.ingestUrl });
    expect(macInteractive).not.toBeNull();
    expect(macInteractive).toContain("PACE_METRICS_TOKEN_FILE");
    expect(macInteractive).toContain('read -rsp "PACE metrics ingest token: " PACE_METRICS_TOKEN </dev/tty; echo');
    expect(macInteractive).toContain("unset PACE_METRICS_TOKEN");
    expect(macInteractive).toContain("--proto '=https' --proto-redir '=https' --tlsv1.2");
    expect(macInteractive).not.toContain(opts.ingestToken);

    expect(macosMetricsCollectorCommand()).toBeNull();
    expect(macosMetricsCollectorCommand({ ...opts, ingestToken: "bad;id" })).toBeNull();
  });
});
