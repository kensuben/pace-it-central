// Pure builders for agent install commands. Inputs are validated because operators paste the result into a root shell.

const HOST_PATTERN = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^[0-9A-Fa-f]*:[0-9A-Fa-f:.]+$/;
const VERSION_PATTERN = /^\d{1,2}\.\d{1,2}\.\d{1,2}$/;
const AGENT_NAME_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const AGENT_GROUP_PATTERN = /^[A-Za-z0-9._,-]{1,128}$/;

export interface EnrollOptions {
  agentName?: string;
  group?: string;
}

export const isValidManagerHost = (value: string) => HOST_PATTERN.test(value);
export const isValidAgentVersion = (value: string) => VERSION_PATTERN.test(value);
export const isValidAgentName = (value: string) => AGENT_NAME_PATTERN.test(value);
export const isValidAgentGroup = (value: string) => AGENT_GROUP_PATTERN.test(value);

function validateOptions(options?: EnrollOptions): { name?: string; group?: string } | null {
  const name = options?.agentName?.trim() || undefined;
  const group = options?.group?.trim() || undefined;
  if (name && !isValidAgentName(name)) return null;
  if (group && !isValidAgentGroup(group)) return null;
  return { name, group };
}

function wrapBashScript(body: string, scriptPath: string, marker: string, failLabel: string): string {
  return [
    `cat <<'${marker}' > ${scriptPath}`,
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `trap 'echo "[FAIL] ${failLabel} stopped at line \${LINENO}. Fix the error above and re-run." >&2; rm -f ${scriptPath}' ERR`,
    body,
    marker,
    `[ "$(id -u)" -eq 0 ] && bash ${scriptPath} || sudo bash ${scriptPath}`,
  ].join("\n");
}

function bashTcpCheckBlock(): string {
  return [
    'check_tcp() {',
    '  local host="$1" port="$2"',
    '  if command -v timeout >/dev/null 2>&1; then',
    '    timeout 5 bash -c "exec 3<>/dev/tcp/${host}/${port}" >/dev/null 2>&1',
    '  else',
    '    bash -c "exec 3<>/dev/tcp/${host}/${port}" >/dev/null 2>&1',
    '  fi',
    '}',
    'for port in 1515 1514; do',
    '  if ! check_tcp "${WAZUH_MANAGER}" "${port}"; then',
    '    echo "[ERROR] Cannot reach TCP ${WAZUH_MANAGER}:${port}." >&2',
    '    echo "        Note: HTTP reverse proxies (e.g. Nginx Proxy Manager) do NOT forward raw TCP 1514/1515." >&2',
    '    echo "        Check firewall rules or enter the Wazuh Manager direct IP instead." >&2',
    '    exit 1',
    '  fi',
    'done',
  ].join("\n");
}

function bashPostInstallVerifyBlock(scriptPath: string): string {
  return [
    'echo "[6/6] Verifying Wazuh agent service and enrollment..."',
    'if ! systemctl is-active --quiet wazuh-agent; then',
    '  echo "[ERROR] wazuh-agent service failed to start." >&2',
    '  journalctl -u wazuh-agent -n 20 --no-pager >&2 || true',
    '  exit 1',
    'fi',
    'for _ in $(seq 1 10); do',
    '  if [ -s /var/ossec/etc/client.keys ]; then',
    '    break',
    '  fi',
    '  sleep 1',
    'done',
    'if [ -s /var/ossec/etc/client.keys ]; then',
    '  echo "[OK] Wazuh Agent is active and enrolled:"',
    `  awk '{print "  Agent ID: " $1 " | Name: " $2}' /var/ossec/etc/client.keys`,
    'else',
    '  echo "[WARN] wazuh-agent is running, but /var/ossec/etc/client.keys is still empty (enrollment pending)." >&2',
    '  echo "       If you specified a group, confirm it exists in Groups & Config and check TCP 1515 connectivity." >&2',
    '  tail -n 20 /var/ossec/logs/ossec.log >&2 || true',
    'fi',
    `rm -f ${scriptPath}`,
  ].join("\n");
}

function bashEnvExports(host: string, opts: { name?: string; group?: string }): string {
  const lines = [`export WAZUH_MANAGER='${host}'`];
  if (opts.name) lines.push(`export WAZUH_AGENT_NAME='${opts.name}'`);
  if (opts.group) lines.push(`export WAZUH_AGENT_GROUP='${opts.group}'`);
  return lines.join("\n");
}

/** Null until the host is valid. Without a version the latest 4.x package is installed. */
export function linuxInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const pkg = version ? `wazuh-agent=${version}-1` : "wazuh-agent";
  const scriptPath = "/tmp/pace-wazuh-install.sh";
  const body = [
    bashEnvExports(host, opts),
    'echo "[1/6] Running preflight checks..."',
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "[ERROR] Please run this script as root or via sudo." >&2',
    '  exit 1',
    'fi',
    'if ! command -v apt-get >/dev/null 2>&1; then',
    '  echo "[ERROR] apt-get not found. Use the RHEL / Rocky / Alma tab for RPM systems." >&2',
    '  exit 1',
    'fi',
    'if ! getent ahosts "${WAZUH_MANAGER}" >/dev/null 2>&1; then',
    '  echo "[ERROR] DNS lookup failed for ${WAZUH_MANAGER}. Check DNS or use the Manager direct IP." >&2',
    '  exit 1',
    'fi',
    bashTcpCheckBlock(),
    `if dpkg-query -W -f='\${Status}' wazuh-agent 2>/dev/null | grep -q "install ok installed"; then`,
    '  echo "[WARN] wazuh-agent is already installed; existing /var/ossec/etc/ossec.conf will be preserved."',
    'fi',
    'echo "[2/6] Checking prerequisites..."',
    'export DEBIAN_FRONTEND=noninteractive',
    'if ! command -v curl >/dev/null 2>&1 || ! command -v gpg >/dev/null 2>&1; then',
    '  apt-get update -qq',
    '  apt-get install -y -qq curl gnupg ca-certificates apt-transport-https',
    'fi',
    'echo "[3/6] Importing Wazuh GPG key..."',
    'install -d -m 755 /usr/share/keyrings',
    'curl -fsSL https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --batch --yes --dearmor -o /usr/share/keyrings/wazuh.gpg',
    'chmod 644 /usr/share/keyrings/wazuh.gpg',
    'echo "[4/6] Configuring Wazuh APT repository..."',
    'echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/4.x/apt/ stable main" > /etc/apt/sources.list.d/wazuh.list',
    'apt-get update -qq',
    `echo "[5/6] Installing and starting ${pkg}..."`,
    `apt-get install -y ${pkg}`,
    'systemctl daemon-reload',
    'systemctl enable --now wazuh-agent',
    bashPostInstallVerifyBlock(scriptPath),
  ].join("\n");
  return wrapBashScript(body, scriptPath, "PACE_WAZUH_EOF", "Wazuh agent installation");
}

/** RHEL / CentOS / Rocky / AlmaLinux (RPM/YUM/DNF). */
export function rhelInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const pkg = version ? `wazuh-agent-${version}-1` : "wazuh-agent";
  const scriptPath = "/tmp/pace-wazuh-install.sh";
  const body = [
    bashEnvExports(host, opts),
    'echo "[1/6] Running preflight checks..."',
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "[ERROR] Please run this script as root or via sudo." >&2',
    '  exit 1',
    'fi',
    'PKG_MGR="$(command -v dnf || command -v yum || true)"',
    'if [ -z "${PKG_MGR}" ]; then',
    '  echo "[ERROR] Neither dnf nor yum was found. Use the Ubuntu / Debian tab for APT systems." >&2',
    '  exit 1',
    'fi',
    'if ! getent ahosts "${WAZUH_MANAGER}" >/dev/null 2>&1; then',
    '  echo "[ERROR] DNS lookup failed for ${WAZUH_MANAGER}. Check DNS or use the Manager direct IP." >&2',
    '  exit 1',
    'fi',
    bashTcpCheckBlock(),
    'if rpm -q wazuh-agent >/dev/null 2>&1; then',
    '  echo "[WARN] wazuh-agent is already installed; existing /var/ossec/etc/ossec.conf will be preserved."',
    'fi',
    'echo "[2/6] Checking prerequisites..."',
    'if ! command -v curl >/dev/null 2>&1; then',
    '  "${PKG_MGR}" install -y curl',
    'fi',
    'echo "[3/6] Importing Wazuh GPG key..."',
    'rpm --import https://packages.wazuh.com/key/GPG-KEY-WAZUH',
    'echo "[4/6] Configuring Wazuh RPM repository..."',
    `cat << 'EOF' > /etc/yum.repos.d/wazuh.repo
[wazuh]
gpgcheck=1
gpgkey=https://packages.wazuh.com/key/GPG-KEY-WAZUH
enabled=1
name=EL-$releasever - Wazuh
baseurl=https://packages.wazuh.com/4.x/yum/
protect=1
EOF`,
    `echo "[5/6] Installing and starting ${pkg}..."`,
    `"\${PKG_MGR}" install -y ${pkg}`,
    'systemctl daemon-reload',
    'systemctl enable --now wazuh-agent',
    bashPostInstallVerifyBlock(scriptPath),
  ].join("\n");
  return wrapBashScript(body, scriptPath, "PACE_WAZUH_EOF", "Wazuh agent installation");
}

/** The MSI download URL names an exact release, so a version is required. */
export function windowsInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const args = [`/i \`"$env:TEMP\\wazuh-agent.msi\`" /q WAZUH_MANAGER=${host}`];
  if (opts.name) args.push(`WAZUH_AGENT_NAME=${opts.name}`);
  if (opts.group) args.push(`WAZUH_AGENT_GROUP=${opts.group}`);
  return [
    "$ErrorActionPreference = 'Stop'",
    'Write-Host "[1/5] Checking Administrator privileges..."',
    "$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())",
    "if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {",
    '  throw "Please run PowerShell as Administrator before executing this script."',
    "}",
    `Write-Host "[2/5] Checking TCP 1515 and 1514 reachability to ${host}..."`,
    "foreach ($port in @(1515, 1514)) {",
    `  $test = Test-NetConnection -ComputerName '${host}' -Port $port -WarningAction SilentlyContinue`,
    "  if (-not $test.TcpTestSucceeded) {",
    `    throw "Cannot reach TCP ${host}:$port. Note: HTTP reverse proxies do NOT forward raw TCP 1514/1515. Check firewall rules or use the Manager direct IP."`,
    "  }",
    "}",
    `Write-Host "[3/5] Downloading wazuh-agent ${version} MSI..."`,
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    `Invoke-WebRequest -Uri "https://packages.wazuh.com/4.x/windows/wazuh-agent-${version}-1.msi" -OutFile "$env:TEMP\\wazuh-agent.msi"`,
    'Write-Host "[4/5] Installing Wazuh agent..."',
    `$proc = Start-Process msiexec.exe -Wait -PassThru -ArgumentList "${args.join(" ")}"`,
    "if ($proc.ExitCode -ne 0) {",
    '  throw "msiexec failed with exit code $($proc.ExitCode)."',
    "}",
    'Write-Host "[5/5] Starting WazuhSvc and verifying enrollment..."',
    "Start-Service WazuhSvc",
    "$keysPath = 'C:\\Program Files (x86)\\ossec-agent\\client.keys'",
    "for ($i = 0; $i -lt 10; $i++) {",
    "  if ((Test-Path $keysPath) -and ((Get-Item $keysPath).Length -gt 0)) { break }",
    "  Start-Sleep -Seconds 1",
    "}",
    "if ((Get-Service WazuhSvc).Status -ne 'Running') {",
    '  throw "WazuhSvc is not running. Check Event Viewer and C:\\Program Files (x86)\\ossec-agent\\ossec.log."',
    "}",
    "if ((Test-Path $keysPath) -and ((Get-Item $keysPath).Length -gt 0)) {",
    '  Write-Host "[OK] Wazuh Agent is running and enrolled:"',
    "  Get-Content $keysPath | ForEach-Object { $p = $_ -split ' '; Write-Host \"  Agent ID: $($p[0]) | Name: $($p[1])\" }",
    "} else {",
    '  Write-Warning "WazuhSvc is running, but client.keys is still empty (enrollment pending). Verify group exists and check TCP 1515."',
    "  Get-Content 'C:\\Program Files (x86)\\ossec-agent\\ossec.log' -Tail 20 -ErrorAction SilentlyContinue",
    "}",
  ].join("\n");
}

/** macOS PKG installer (auto-detects Apple Silicon or Intel). Requires exact version. */
export function macosInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const scriptPath = "/tmp/pace-wazuh-install.sh";
  const envParts = [`WAZUH_MANAGER='${host}'`];
  if (opts.name) envParts.push(`WAZUH_AGENT_NAME='${opts.name}'`);
  if (opts.group) envParts.push(`WAZUH_AGENT_GROUP='${opts.group}'`);
  const body = [
    bashEnvExports(host, opts),
    'echo "[1/5] Running preflight checks..."',
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "[ERROR] Please run this script as root or via sudo." >&2',
    '  exit 1',
    'fi',
    'if command -v dscacheutil >/dev/null 2>&1; then',
    '  if ! dscacheutil -q host -a name "${WAZUH_MANAGER}" | grep -qE "ip_address:|ipv6_address:" && ! echo "${WAZUH_MANAGER}" | grep -qE "^[0-9.]+$|:"; then',
    '    if command -v dig >/dev/null 2>&1 && [ -z "$(dig +short "${WAZUH_MANAGER}" 2>/dev/null)" ]; then',
    '      echo "[ERROR] DNS lookup failed for ${WAZUH_MANAGER}. Check DNS or use the Manager direct IP." >&2',
    '      exit 1',
    '    fi',
    '  fi',
    'fi',
    'for port in 1515 1514; do',
    '  if ! nc -zw 5 "${WAZUH_MANAGER}" "${port}" >/dev/null 2>&1; then',
    '    echo "[ERROR] Cannot reach TCP ${WAZUH_MANAGER}:${port}." >&2',
    '    echo "        Note: HTTP reverse proxies do NOT forward raw TCP 1514/1515. Check firewall rules or use the Manager direct IP." >&2',
    '    exit 1',
    '  fi',
    'done',
    'echo "[2/5] Detecting CPU architecture and downloading PKG..."',
    '[ "$(uname -m)" = "arm64" ] && ARCH="arm64" || ARCH="intel64"',
    `curl -fSL "https://packages.wazuh.com/4.x/macos/wazuh-agent-${version}-1.\${ARCH}.pkg" -o /tmp/wazuh-agent.pkg`,
    'echo "[3/5] Writing enrollment variables and installing..."',
    `echo "${envParts.join(" ")}" > /tmp/wazuh_envs`,
    'installer -pkg /tmp/wazuh-agent.pkg -target /',
    'echo "[4/5] Starting wazuh-agent..."',
    '/Library/Ossec/bin/wazuh-control start',
    'echo "[5/5] Verifying enrollment..."',
    'for _ in $(seq 1 10); do',
    '  if [ -s /Library/Ossec/etc/client.keys ]; then',
    '    break',
    '  fi',
    '  sleep 1',
    'done',
    'if [ -s /Library/Ossec/etc/client.keys ]; then',
    '  echo "[OK] Wazuh Agent is active and enrolled:"',
    `  awk '{print "  Agent ID: " $1 " | Name: " $2}' /Library/Ossec/etc/client.keys`,
    'else',
    '  echo "[WARN] wazuh-agent started, but /Library/Ossec/etc/client.keys is still empty (enrollment pending)." >&2',
    '  tail -n 20 /Library/Ossec/logs/ossec.log >&2 || true',
    'fi',
    `rm -f /tmp/wazuh-agent.pkg /tmp/wazuh_envs ${scriptPath}`,
  ].join("\n");
  return wrapBashScript(body, scriptPath, "PACE_WAZUH_EOF", "Wazuh agent installation");
}

/** Optional PACE Linux host metrics collector setup (feeds rule IDs 100010-100016). */
export function linuxMetricsCollectorCommand(): string {
  const scriptPath = "/tmp/pace-metrics-collector-install.sh";
  const body = [
    'echo "[1/4] Checking prerequisites..."',
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "[ERROR] Please run this script as root or via sudo." >&2',
    '  exit 1',
    'fi',
    'if [ ! -d /var/ossec ] || ! id wazuh >/dev/null 2>&1; then',
    `  echo "[ERROR] wazuh-agent is not installed (/var/ossec or user 'wazuh' missing). Run the Agent install script above FIRST." >&2`,
    '  exit 1',
    'fi',
    'if ! command -v curl >/dev/null 2>&1; then',
    '  echo "[ERROR] curl is required. Install curl and re-run." >&2',
    '  exit 1',
    'fi',
    'echo "[2/4] Preparing /var/ossec/wodles..."',
    'install -d -o root -g wazuh -m 750 /var/ossec/wodles',
    'echo "[3/4] Downloading and validating metrics-collector.sh..."',
    'TMP_METRICS="/tmp/pace-metrics-collector.sh"',
    'rm -f "${TMP_METRICS}"',
    'curl -fSL https://raw.githubusercontent.com/kensuben/pace-it-central/main/infra/wazuh/metrics-collector.sh -o "${TMP_METRICS}"',
    'if [ ! -s "${TMP_METRICS}" ] || [ "$(head -n 1 "${TMP_METRICS}")" != "#!/usr/bin/env bash" ]; then',
    '  echo "[ERROR] Downloaded metrics-collector.sh is empty or invalid." >&2',
    '  rm -f "${TMP_METRICS}"',
    '  exit 1',
    'fi',
    'install -o root -g wazuh -m 750 "${TMP_METRICS}" /var/ossec/wodles/metrics-collector.sh',
    'rm -f "${TMP_METRICS}"',
    'echo "[4/4] Verifying SOC_METRICS JSON output..."',
    'OUTPUT="$(/var/ossec/wodles/metrics-collector.sh)"',
    'case "${OUTPUT}" in',
    '  "SOC_METRICS "*)',
    '    echo "[OK] Verified metrics output: ${OUTPUT}"',
    `    echo "     Next: assign the 'PACE Metrics Wodle' template in Groups & Config and restart wazuh-agent."`,
    '    ;;',
    '  *)',
    '    echo "[ERROR] Unexpected metrics-collector.sh output: ${OUTPUT}" >&2',
    '    exit 1',
    '    ;;',
    'esac',
    `rm -f ${scriptPath}`,
  ].join("\n");
  return wrapBashScript(body, scriptPath, "PACE_METRICS_EOF", "PACE metrics collector setup");
}
