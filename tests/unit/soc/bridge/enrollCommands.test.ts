import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  isValidEnrollmentToken,
  isValidGpgFingerprint,
  isWazuhV5Version,
  linuxInstallCommand,
  linuxInstallScript,
  linuxMetricsCollectorCommand,
  linuxMetricsCollectorScript,
  macosInstallCommand,
  macosInstallScript,
  macosMetricsCollectorCommand,
  macosMetricsCollectorScript,
  METRICS_COLLECTOR_SCRIPT,
  rhelInstallCommand,
  rhelInstallScript,
  WAZUH_OFFICIAL_GPG_FPR,
  windowsInstallCommand,
  windowsMetricsCollectorCommand,
} from "@/app/soc/devices/enrollCommands";

const FAKE_HOST = "wazuh.example.test";
const FAKE_INGEST_URL = "https://itcentral.example.test/api/soc/metrics/ingest";
const isLinux = process.platform === "linux";

describe("enroll commands", () => {
  it("generates hardened Wazuh 5.0 Debian/Ubuntu scripts with TCP 1517, GPG fingerprint check, needrestart safety, and silent token prompt", () => {
    const raw = linuxInstallScript(FAKE_HOST, "5.0.0", { agentName: "web-01" });
    const apt = linuxInstallCommand(FAKE_HOST, "5.0.0", { agentName: "web-01" });
    expect(raw).not.toBeNull();
    expect(apt).not.toBeNull();
    expect(raw!.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(raw).not.toContain("mktemp /tmp/pace-install");
    expect(raw).not.toContain('rm -f "$0"');
    expect(raw).not.toContain('rm -f -- "$0"');

    expect(apt).toContain("PACE_TMP=\"$(mktemp /tmp/pace-install.XXXXXXXX)\"");
    expect(apt).toContain("rm -f -- \"$PACE_TMP\"");
    expect(apt).toContain("set -Eeuo pipefail");
    expect(apt).toContain("umask 077");
    expect(apt).toContain("https://packages.wazuh.com/production/5.x/apt/");
    expect(apt).toContain("for port in 1517; do");
    expect(apt).toContain(`WAZUH_GPG_FPR='${WAZUH_OFFICIAL_GPG_FPR}'`);
    expect(apt).toContain("apt-mark hold wazuh-agent");
    expect(apt).toContain("status='connected'");
    expect(apt).toContain('read -rsp "Wazuh 5.0 enrollment token:');
    expect(apt).toContain("WAZUH_TOKEN_FILE");
    expect(apt).toContain("TOKEN_CHAR_RE='^[A-Za-z0-9._~+/=-]+$'");
    expect(apt).not.toContain("{8,4096}");
    expect(apt).toContain("WAZUH_AGENT_NAME='web-01'");
    expect(apt).toContain("apt-get install -y wazuh-agent=5.0.0-1");
  });

  it("never embeds tokens across OS builders, uses safe wrappers, frees Windows BSTR, cleans macOS wazuh_envs, and preserves 4.x compatibility", () => {
    const apt5 = linuxInstallCommand(FAKE_HOST, "5.0.0", {
      agentName: "web-01",
      group: "app-servers",
    });
    const rhel5 = rhelInstallCommand(FAKE_HOST, "5.0.0", {
      agentName: "db-01",
      group: "app-servers",
    });
    const win5 = windowsInstallCommand(FAKE_HOST, "5.0.0", {
      agentName: "win-01",
      group: "app-servers",
    });
    const mac5 = macosInstallCommand(FAKE_HOST, "5.0.0", {
      agentName: "mac-01",
      group: "app-servers",
    });
    const apt4 = linuxInstallCommand(FAKE_HOST, "4.14.12", {
      agentName: "legacy-01",
      group: "app-servers",
    });
    const macRaw = macosInstallScript(FAKE_HOST, "5.0.0", {
      agentName: "mac-01",
      group: "app-servers",
    });
    const rhelRaw = rhelInstallScript(FAKE_HOST, "5.0.0", {
      agentName: "db-01",
      group: "app-servers",
    });

    for (const script of [apt5, rhel5, win5, mac5, apt4, macRaw, rhelRaw]) {
      expect(script).not.toBeNull();
      expect(script).not.toContain("\r");
      expect(script).not.toContain("WAZUH_ENROLLMENT_TOKEN='");
      expect(script).not.toContain("/tmp/pace-wazuh-install.sh");
    }

    expect(apt5).toContain("export WAZUH_AGENT_GROUP='app-servers'");
    expect(apt5).toContain("WAZUH_AGENT_GROUP='app-servers'");
    expect(apt5).toContain('read -rsp "Wazuh 5.0 enrollment token:');

    expect(rhel5).toContain("https://packages.wazuh.com/production/5.x/yum/");
    expect(rhel5).toContain("for port in 1517; do");
    expect(rhel5).toContain("export WAZUH_AGENT_GROUP='app-servers'");
    expect(rhel5).toContain('read -rsp "Wazuh 5.0 enrollment token:');
    expect(rhelRaw!.startsWith("#!/usr/bin/env bash\n")).toBe(true);

    expect(win5).toContain("https://packages.wazuh.com/production/5.x/windows/wazuh-agent-5.0.0.msi");
    expect(win5).toContain("@(1517)");
    expect(win5).toContain("WAZUH_ENROLLMENT_TOKEN");
    expect(win5).toContain("WAZUH_AGENT_GROUP=app-servers");
    expect(win5).toContain('Read-Host -Prompt "Wazuh 5.0 enrollment token" -AsSecureString');
    expect(win5).toContain("ZeroFreeBSTR");
    expect(win5).toContain("finally {");

    expect(mac5).toContain("https://packages.wazuh.com/production/5.x/macos/wazuh-agent-5.0.0.${ARCH}.pkg");
    expect(mac5).toContain("for port in 1517; do");
    expect(mac5).toContain("WAZUH_AGENT_GROUP='app-servers'");
    expect(mac5).toContain("status='connected'");
    expect(mac5).toContain("stat -f '%u %Lp'");
    expect(mac5).toContain("rm -f -- /tmp/wazuh_envs");
    expect(mac5).toContain("(umask 077 && set -C && : > /tmp/wazuh_envs)");
    const macCleanupSection = macRaw!.slice(macRaw!.indexOf("cleanup() {"), macRaw!.indexOf("trap cleanup EXIT"));
    expect(macCleanupSection).toContain("rm -f -- /tmp/wazuh_envs");
    expect(macRaw!.startsWith("#!/usr/bin/env bash\n")).toBe(true);

    // Legacy 4.x compatibility
    expect(apt4).toContain("https://packages.wazuh.com/4.x/apt/");
    expect(apt4).toContain("for port in 1515 1514; do");
    expect(apt4).toContain("WAZUH_AGENT_GROUP='app-servers'");
    expect(apt4).toContain("apt-mark hold wazuh-agent");
  });

  it("sets NEEDRESTART_SUSPEND=1 before the first apt-get, limits --no-upgrade to prerequisites, and uses an if-block reminder on Ubuntu 5.x and 4.x", () => {
    for (const version of ["5.0.0", "4.14.12"]) {
      const script = linuxInstallScript(FAKE_HOST, version, { agentName: "web-01" })!;
      const lines = script.split("\n");
      const suspendIdx = lines.findIndex((line) => line.includes("export NEEDRESTART_SUSPEND=1"));
      const firstAptGetIdx = lines.findIndex((line) => /^(?:\S+=\S+\s+)*apt-get\s/.test(line));
      expect(suspendIdx).toBeGreaterThan(-1);
      expect(firstAptGetIdx).toBeGreaterThan(suspendIdx);

      const noUpgradeLines = lines.filter((line) => line.includes("--no-upgrade"));
      expect(noUpgradeLines).toHaveLength(1);
      expect(noUpgradeLines[0]).toContain("curl gnupg ca-certificates apt-transport-https");
      expect(noUpgradeLines[0]).not.toContain("wazuh-agent");

      const wazuhInstallLine = lines.find((line) => line.includes("apt-get install -y wazuh-agent"));
      expect(wazuhInstallLine).toBeDefined();
      expect(wazuhInstallLine).not.toContain("--no-upgrade");

      expect(script).toContain("if command -v needrestart >/dev/null 2>&1; then");
      expect(script).toContain("sudo needrestart -r l");
      expect(script).not.toContain("needrestart >/dev/null 2>&1 &&");
    }
  });

  it("refuses shell metacharacters, invalid fingerprints, and incomplete input", () => {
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
    expect(linuxInstallCommand("host", "5.0.0", { gpgFingerprint: "NOT-A-FINGERPRINT" })).toBeNull();
    expect(isValidEnrollmentToken("short")).toBe(false);
    expect(isValidGpgFingerprint(WAZUH_OFFICIAL_GPG_FPR)).toBe(true);
    expect(isWazuhV5Version("5.0.0")).toBe(true);
    expect(isWazuhV5Version("4.14.12")).toBe(false);
  });

  it("embeds metrics-collector.sh byte-for-byte with stdin auth header, strict TLS curl args, and no -L/-k/--insecure", () => {
    const filePath = path.resolve(process.cwd(), "infra/wazuh/metrics-collector.sh");
    const diskScript = readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    expect(METRICS_COLLECTOR_SCRIPT).toBe(diskScript);
    expect(diskScript).toContain("--proto '=https' --proto-redir '=https' --tlsv1.2");
    expect(diskScript).toContain("curl -K -");
    expect(diskScript).toContain("PACE_METRICS_DISK_PATHS");
    expect(diskScript).toContain("/var/lib/docker");
    expect(diskScript).not.toMatch(/(^|\s)-k(\s|$)/);
    expect(diskScript).not.toMatch(/(^|\s)-L(\s|$)/);
    expect(diskScript).not.toContain("--insecure");
    expect(diskScript).not.toContain("-H \"Authorization: Bearer");
  });

  it("provides hardened Linux metrics collector scripts with strict systemd unit, silent token prompt, and safe paste wrapper", () => {
    const rawWodle = linuxMetricsCollectorScript();
    const cmd = linuxMetricsCollectorCommand();
    expect(rawWodle).not.toBeNull();
    expect(cmd).not.toBeNull();
    expect(rawWodle!.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(rawWodle).not.toContain("\r");
    expect(cmd).not.toContain("\r");
    expect(cmd).toContain("PACE_TMP=\"$(mktemp /tmp/pace-install.XXXXXXXX)\"");
    expect(cmd).toContain("rm -f -- \"$PACE_TMP\"");
    expect(cmd).toContain("set -Eeuo pipefail");
    expect(cmd).toContain("umask 077");
    expect(cmd).toContain("[ -d /var/ossec ] && id wazuh >/dev/null 2>&1");
    expect(cmd).toContain("install -d -o root -g wazuh -m 750 /var/ossec/wodles");
    expect(cmd).toContain("cat << 'PACE_COLLECTOR_SCRIPT_EOF' > \"$WORK/metrics-collector.sh\"");
    expect(cmd).not.toContain("raw.githubusercontent.com");
    expect(cmd).toContain("SOC_METRICS");

    const direct = linuxMetricsCollectorCommand({
      ingestUrl: FAKE_INGEST_URL,
    });
    expect(direct).not.toBeNull();
    expect(direct).not.toContain("\r");
    expect(direct).not.toContain("raw.githubusercontent.com");
    expect(direct).not.toMatch(/^PACE_METRICS_TOKEN=[A-Za-z0-9._~+/=-]{16,256}$/m);
    expect(direct).not.toContain("PACE_METRICS_TOKEN='");
    expect(direct).toContain("PACE_METRICS_TOKEN_FILE");
    expect(direct).toContain('read -rsp "PACE metrics ingest token: " PACE_METRICS_TOKEN </dev/tty; echo');
    expect(direct).toContain("TOKEN_CHAR_RE='^[A-Za-z0-9._~+/=-]+$'");
    expect(direct).not.toContain("{16,256}");
    expect(direct).toContain("printf 'PACE_METRICS_URL=%s\\nPACE_METRICS_TOKEN=%s\\n'");
    expect(direct).toContain("unset PACE_METRICS_TOKEN");
    expect(direct).toContain("/etc/pace-metrics.env");
    expect(direct).toContain("pace-metrics.timer");
    expect(direct).toContain("User=wazuh");
    expect(direct).toContain("Group=wazuh");
    expect(direct).toContain("Environment=PACE_METRICS_STRICT=1");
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

    expect(
      linuxMetricsCollectorCommand({
        ingestUrl: "https://bad;rm -rf /",
      }),
    ).toBeNull();
  });

  it("generates hardened Windows Scheduled Task (-Strict) and macOS launchd (PACE_METRICS_STRICT=1) metrics collectors without embedded tokens", () => {
    const win = windowsMetricsCollectorCommand({ ingestUrl: FAKE_INGEST_URL });
    expect(win).not.toBeNull();
    expect(win).toContain("pace-metrics.ps1");
    expect(win).toContain("PACE-Host-Metrics");
    expect(win).toContain("Win32_OperatingSystem");
    expect(win).toContain("Win32_LogicalDisk");
    expect(win).toContain('Read-Host -Prompt "PACE metrics ingest token" -AsSecureString');
    expect(win).toContain("ZeroFreeBSTR");
    expect(win).toContain('icacls $scriptPath /inheritance:r /grant:r "SYSTEM:(RX)" "Administrators:(F)"');
    expect(win).toContain(FAKE_INGEST_URL);

    // Check the exact New-ScheduledTaskAction line (not just the trailing test command).
    const taskActionLine = win!.split("\n").find((line) => line.includes("New-ScheduledTaskAction"));
    expect(taskActionLine).toBeDefined();
    expect(taskActionLine).toContain("-Strict");

    expect(windowsMetricsCollectorCommand()).toBeNull();
    expect(windowsMetricsCollectorCommand({ ingestUrl: "https://bad;calc" })).toBeNull();

    const macRaw = macosMetricsCollectorScript({ ingestUrl: FAKE_INGEST_URL });
    const mac = macosMetricsCollectorCommand({ ingestUrl: FAKE_INGEST_URL });
    expect(macRaw).not.toBeNull();
    expect(mac).not.toBeNull();
    expect(macRaw!.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(macRaw).not.toContain("\r");
    expect(mac).not.toContain("\r");
    expect(mac).toContain("PACE_TMP=\"$(mktemp /tmp/pace-install.XXXXXXXX)\"");
    expect(mac).toContain("rm -f -- \"$PACE_TMP\"");
    expect(mac).toContain("/Library/Ossec/wodles/metrics-collector.sh");
    expect(mac).toContain("vn.edu.pace.metrics.plist");
    expect(mac).toContain("<key>EnvironmentVariables</key><dict><key>PACE_METRICS_STRICT</key><string>1</string></dict>");
    expect(mac).toContain("curl -K -");
    expect(mac).toContain("read -r agent_id agent_name _ <");
    expect(mac).toContain("|| true");
    expect(mac).toContain("--proto '=https' --proto-redir '=https' --tlsv1.2");
    expect(mac).toContain("PACE_METRICS_TOKEN_FILE");
    expect(mac).toContain("stat -f '%u %Lp'");
    expect(mac).toContain('read -rsp "PACE metrics ingest token: " PACE_METRICS_TOKEN </dev/tty; echo');
    expect(mac).toContain("unset PACE_METRICS_TOKEN");
    expect(mac).not.toContain("-H \"Authorization: Bearer");
    expect(mac).not.toContain("{16,256}");

    expect(macosMetricsCollectorCommand()).toBeNull();
  });
});

describe.skipIf(!isLinux)("bash syntax and metrics-collector runtime checks (Linux only)", () => {
  const scriptPath = path.resolve(process.cwd(), "infra/wazuh/metrics-collector.sh");
  const fakeToken = "fake-token-0123456789abcdef";

  it("passes bash -n for every raw and paste-wrapped bash script", () => {
    const scripts = [
      linuxInstallScript(FAKE_HOST, "5.0.0", { agentName: "web-01", group: "app" }),
      linuxInstallCommand(FAKE_HOST, "5.0.0", { agentName: "web-01", group: "app" }),
      linuxInstallScript(FAKE_HOST, "4.14.12", { agentName: "web-01", group: "app" }),
      linuxInstallCommand(FAKE_HOST, "4.14.12", { agentName: "web-01", group: "app" }),
      rhelInstallScript(FAKE_HOST, "5.0.0", { agentName: "db-01", group: "app" }),
      rhelInstallCommand(FAKE_HOST, "5.0.0", { agentName: "db-01", group: "app" }),
      macosInstallScript(FAKE_HOST, "5.0.0", { agentName: "mac-01", group: "app" }),
      macosInstallCommand(FAKE_HOST, "5.0.0", { agentName: "mac-01", group: "app" }),
      linuxMetricsCollectorScript(),
      linuxMetricsCollectorCommand(),
      linuxMetricsCollectorScript({ ingestUrl: FAKE_INGEST_URL }),
      linuxMetricsCollectorCommand({ ingestUrl: FAKE_INGEST_URL }),
      macosMetricsCollectorScript({ ingestUrl: FAKE_INGEST_URL }),
      macosMetricsCollectorCommand({ ingestUrl: FAKE_INGEST_URL }),
    ];
    for (const s of scripts) {
      expect(s).not.toBeNull();
      execFileSync("bash", ["-n"], { input: s!, encoding: "utf8" });
    }
  });

  async function withCollectorFixtures(
    fn: (ctx: { dir: string; binDir: string; procDir: string; keysPath: string; envPath: string }) => Promise<void>,
  ) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "pace-metrics-test-"));
    const binDir = path.join(dir, "bin");
    const procDir = path.join(dir, "proc");
    const keysPath = path.join(dir, "client.keys");
    const envPath = path.join(dir, "pace-metrics.env");
    execFileSync("mkdir", ["-p", binDir, procDir]);
    const statPath = path.join(procDir, "stat");
    writeFileSync(statPath, "cpu  100 0 100 800 0 0 0 0\n");
    writeFileSync(path.join(procDir, "meminfo"), "MemTotal: 1000 kB\nMemAvailable: 500 kB\n");
    writeFileSync(keysPath, "001 test-agent any secret\n");
    writeFileSync(envPath, "");
    // Advance /proc/stat during the 0.5s sleep so cpu_sample computes a positive delta without real waiting.
    const fakeSleep = path.join(binDir, "sleep");
    writeFileSync(fakeSleep, `#!/usr/bin/env bash\nprintf 'cpu  150 0 150 900 0 0 0 0\\n' > '${statPath}'\n`);
    chmodSync(fakeSleep, 0o755);
    try {
      await fn({ dir, binDir, procDir, keysPath, envPath });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("handles HTTP 201, 401, 302, missing URL/token, and empty client.keys in strict and non-strict modes", async () => {
    let responseCode = 201;
    const server = http.createServer((_req, res) => {
      res.writeHead(responseCode, { Location: "http://127.0.0.1/redirect" });
      res.end("SENSITIVE_BODY_SHOULD_NOT_PRINT");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/ingest`;

    try {
      await withCollectorFixtures(async ({ binDir, procDir, keysPath, envPath }) => {
        const run = (strict: string, overrides: Record<string, string>) => {
          writeFileSync(path.join(procDir, "stat"), "cpu  100 0 100 800 0 0 0 0\n");
          // Async on purpose: spawnSync would block the event loop, so the HTTP server above could never answer.
          return new Promise<{ status: number | null; stderr: string }>((resolve, reject) => {
            const child = spawn("bash", [scriptPath], {
              stdio: ["ignore", "ignore", "pipe"],
              env: {
                ...process.env,
                NO_PROXY: "127.0.0.1",
                no_proxy: "127.0.0.1",
                PATH: `${binDir}:${process.env.PATH ?? ""}`,
                PROC_ROOT: procDir,
                WAZUH_CLIENT_KEYS: keysPath,
                PACE_METRICS_ENV: envPath,
                PACE_METRICS_STRICT: strict,
                ...overrides,
              },
            });
            let stderr = "";
            child.stderr.on("data", (chunk) => (stderr += String(chunk)));
            child.on("error", reject);
            child.on("close", (status) => resolve({ status, stderr }));
          });
        };

        // Strict HTTP 201 -> 0
        responseCode = 201;
        expect((await run("1", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken })).status).toBe(0);

        // Strict HTTP 401 -> non-zero, no token or response body leaked
        responseCode = 401;
        const r401 = await run("1", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken });
        expect(r401.status).not.toBe(0);
        // The exact code proves the server answered; a timeout would also be non-zero.
        expect(r401.stderr).toContain("HTTP 401");
        expect(r401.stderr).not.toContain(fakeToken);
        expect(r401.stderr).not.toContain("SENSITIVE_BODY_SHOULD_NOT_PRINT");
        // Non-strict HTTP 401 -> 0
        expect((await run("0", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken })).status).toBe(0);

        // Strict HTTP 302 -> non-zero
        responseCode = 302;
        const r302 = await run("1", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken });
        expect(r302.status).not.toBe(0);
        expect(r302.stderr).toContain("HTTP 302");
        // Non-strict HTTP 302 -> 0
        expect((await run("0", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken })).status).toBe(0);

        // Missing URL / token
        const rNoUrl = await run("1", { PACE_METRICS_URL: "", PACE_METRICS_TOKEN: fakeToken });
        expect(rNoUrl.status).not.toBe(0);
        expect(rNoUrl.stderr.trim().length).toBeGreaterThan(0);
        expect((await run("0", { PACE_METRICS_URL: "", PACE_METRICS_TOKEN: fakeToken })).status).toBe(0);

        const rNoTok = await run("1", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: "" });
        expect(rNoTok.status).not.toBe(0);
        expect(rNoTok.stderr.trim().length).toBeGreaterThan(0);
        expect((await run("0", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: "" })).status).toBe(0);

        // Empty client.keys: strict exits non-zero WITH message; non-strict exits 0
        writeFileSync(keysPath, "");
        const rEmptyStrict = await run("1", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken });
        expect(rEmptyStrict.status).not.toBe(0);
        expect(rEmptyStrict.stderr.trim().length).toBeGreaterThan(0);
        const rEmptyNonStrict = await run("0", { PACE_METRICS_URL: url, PACE_METRICS_TOKEN: fakeToken });
        expect(rEmptyNonStrict.status).toBe(0);
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("passes the metrics token via stdin and never in curl argv (both strict and non-strict)", async () => {
    await withCollectorFixtures(async ({ dir, binDir, procDir, keysPath, envPath }) => {
      const argvLog = path.join(dir, "curl-argv.log");
      const stdinLog = path.join(dir, "curl-stdin.log");
      const fakeCurl = path.join(binDir, "curl");
      writeFileSync(
        fakeCurl,
        [
          "#!/usr/bin/env bash",
          `printf '%s\\n' "$@" > '${argvLog}'`,
          `cat > '${stdinLog}'`,
          "printf '201'",
        ].join("\n"),
      );
      chmodSync(fakeCurl, 0o755);

      for (const strict of ["1", "0"]) {
        writeFileSync(path.join(procDir, "stat"), "cpu  100 0 100 800 0 0 0 0\n");
        const res = spawnSync("bash", [scriptPath], {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${binDir}:${process.env.PATH ?? ""}`,
            PROC_ROOT: procDir,
            WAZUH_CLIENT_KEYS: keysPath,
            PACE_METRICS_ENV: envPath,
            PACE_METRICS_URL: FAKE_INGEST_URL,
            PACE_METRICS_TOKEN: fakeToken,
            PACE_METRICS_STRICT: strict,
          },
        });
        expect(res.status).toBe(0);
        expect(readFileSync(argvLog, "utf8")).not.toContain(fakeToken);
        expect(readFileSync(stdinLog, "utf8")).toContain(fakeToken);
      }
    });
  });
});
