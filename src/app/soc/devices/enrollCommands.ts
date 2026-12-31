// Pure builders for hardened Wazuh 5.x (token-based HTTPS :1517) and 4.x (legacy :1514/:1515) agent install scripts.
// Inputs are strictly validated because operators execute the generated output as root / Administrator.
// Secrets (enrollment tokens, metrics ingest tokens) are NEVER embedded in generated scripts.

export const WAZUH_OFFICIAL_GPG_FPR = "0DCFCA5547B19D2A6099506096B3EE5F29111145";

const HOST_PATTERN = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^[0-9A-Fa-f]*:[0-9A-Fa-f:.]+$/;
const VERSION_PATTERN = /^\d{1,2}\.\d{1,2}\.\d{1,2}$/;
const AGENT_NAME_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const AGENT_GROUP_PATTERN = /^[A-Za-z0-9._,-]{1,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
const GPG_FPR_PATTERN = /^[0-9A-F]{40}$/;

export interface EnrollOptions {
  agentName?: string;
  group?: string;
  gpgFingerprint?: string;
}

export const isValidManagerHost = (value: string) => HOST_PATTERN.test(value);
export const isValidAgentVersion = (value: string) => VERSION_PATTERN.test(value);
export const isValidAgentName = (value: string) => AGENT_NAME_PATTERN.test(value);
export const isValidAgentGroup = (value: string) => AGENT_GROUP_PATTERN.test(value);
export const isValidEnrollmentToken = (value: string) => TOKEN_PATTERN.test(value.trim());
export const isValidGpgFingerprint = (value: string) =>
  GPG_FPR_PATTERN.test(value.replace(/\s+/g, "").toUpperCase());
export const isWazuhV5Version = (version: string) => !version.trim() || version.trim().startsWith("5.");

function normalizeOptions(options?: EnrollOptions): {
  name?: string;
  group?: string;
  gpgFpr: string;
} | null {
  const name = options?.agentName?.trim() || undefined;
  const group = options?.group?.trim() || undefined;
  const rawFpr = options?.gpgFingerprint?.trim() || WAZUH_OFFICIAL_GPG_FPR;
  const gpgFpr = rawFpr.replace(/\s+/g, "").toUpperCase();

  if (name && !isValidAgentName(name)) return null;
  if (group && !isValidAgentGroup(group)) return null;
  if (!GPG_FPR_PATTERN.test(gpgFpr)) return null;
  return { name, group, gpgFpr };
}

function buildHardenedBashScript(
  body: string,
  failLabel: string,
  extraCleanup: readonly string[] = [],
): string {
  return [
    "#!/usr/bin/env bash",
    "set -Eeuo pipefail",
    "umask 077",
    "export PATH=/usr/sbin:/usr/bin:/sbin:/bin",
    'die() { echo "[ERROR] $*" >&2; exit 1; }',
    'WORK=""',
    "cleanup() {",
    "  local rc=$?",
    '  if [ -n "$WORK" ]; then rm -rf -- "$WORK"; fi',
    ...extraCleanup.map((line) => `  ${line}`),
    `  if [ "$rc" -ne 0 ]; then echo "[FAIL] ${failLabel} stopped (exit \${rc})." >&2; fi`,
    "}",
    "trap cleanup EXIT",
    body,
  ]
    .join("\n")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function wrapPasteableBash(script: string, marker = "PACE_WAZUH_EOF"): string {
  const cleanScript = script.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return [
    `PACE_TMP="$(mktemp /tmp/pace-install.XXXXXXXX)" && cat <<'${marker}' > "$PACE_TMP"`,
    cleanScript,
    marker,
    'if [ -s "$PACE_TMP" ]; then if [ "$(id -u)" -eq 0 ]; then bash "$PACE_TMP"; else sudo bash "$PACE_TMP"; fi; fi; rm -f -- "$PACE_TMP"',
  ].join("\n");
}

function bashTcpCheckBlock(ports: readonly number[]): string {
  return [
    "check_tcp() {",
    '  local host="$1" port="$2"',
    "  if command -v timeout >/dev/null 2>&1; then",
    '    timeout 5 bash -c \'exec 3<>"/dev/tcp/$1/$2"\' _ "$host" "$port" 2>/dev/null',
    "  else",
    '    bash -c \'exec 3<>"/dev/tcp/$1/$2"\' _ "$host" "$port" 2>/dev/null',
    "  fi",
    "}",
    `for port in ${ports.join(" ")}; do`,
    '  check_tcp "$WAZUH_MANAGER" "$port" || {',
    '    echo "[ERROR] Cannot reach TCP ${WAZUH_MANAGER}:${port}." >&2',
    `    echo "        Note: HTTP reverse proxies (e.g. Nginx Proxy Manager) do NOT forward raw TCP ${ports.join("/")}." >&2`,
    '    die "Check firewall rules or use the Wazuh Manager direct IP instead."',
    "  }",
    "done",
  ].join("\n");
}

function bashGpgVerifyBlock(gpgFpr: string): string {
  return [
    `WAZUH_GPG_FPR='${gpgFpr}'`,
    'WORK="$(mktemp -d)"',
    'curl -fsSL --proto \'=https\' --proto-redir \'=https\' --tlsv1.2 https://packages.wazuh.com/key/GPG-KEY-WAZUH -o "$WORK/key.asc"',
    'mapfile -t FPRS < <(gpg --homedir "$WORK" --batch --show-keys --with-colons "$WORK/key.asc" | awk -F: \'$1=="pub"{p=1} $1=="fpr"&&p{print $10; p=0}\')',
    '[ "${#FPRS[@]}" -eq 1 ] || die "Expected exactly 1 primary key in GPG-KEY-WAZUH, got ${#FPRS[@]}."',
    '[ "${FPRS[0]}" = "$WAZUH_GPG_FPR" ] || die "GPG fingerprint mismatch: ${FPRS[0]}"',
    'gpg --homedir "$WORK" --batch --yes --dearmor -o "$WORK/wazuh.gpg" "$WORK/key.asc"',
    "install -d -m 755 /usr/share/keyrings",
    'install -o root -g root -m 644 "$WORK/wazuh.gpg" /usr/share/keyrings/wazuh.gpg',
  ].join("\n");
}

/**
 * Reads a secret from a root-owned 0600 file or silently from /dev/tty.
 * Separates length check from character-class regex because macOS ERE limits `{m,n}` to 255.
 */
function bashReadAndValidateTokenBlock(options: {
  varName: string;
  fileEnvName: string;
  prompt: string;
  minLen: number;
  maxLen: number;
  label: string;
  macStat?: boolean;
}): string {
  const { varName, fileEnvName, prompt, minLen, maxLen, label, macStat } = options;
  const statCmd = macStat ? `stat -f '%u %Lp' "$${fileEnvName}"` : `stat -c '%u %a' "$${fileEnvName}"`;
  return [
    `if [ -n "\${${fileEnvName}:-}" ]; then`,
    `  [ "$(${statCmd})" = "0 600" ] || die "${fileEnvName} must be owned by root with mode 600."`,
    `  ${varName}=$(<"$${fileEnvName}")`,
    "else",
    `  read -rsp "${prompt}" ${varName} </dev/tty; echo`,
    "fi",
    `${varName}="\${${varName}//$'\\r'/}"`,
    `${varName}="\${${varName}#"\${${varName}%%[![:space:]]*}"}"`,
    `${varName}="\${${varName}%"\${${varName}##*[![:space:]]}"}"`,
    `[ -n "$${varName}" ] || die "${label} is empty."`,
    `[ "\${#${varName}}" -ge ${minLen} ] && [ "\${#${varName}}" -le ${maxLen} ] || die "${label} has an invalid length (expected ${minLen}-${maxLen} characters)."`,
    "TOKEN_CHAR_RE='^[A-Za-z0-9._~+/=-]+$'",
    `[[ "$${varName}" =~ $TOKEN_CHAR_RE ]] || die "${label} contains invalid characters."`,
  ].join("\n");
}

function bashTokenPromptBlock(macStat = false): string {
  return bashReadAndValidateTokenBlock({
    varName: "WAZUH_ENROLLMENT_TOKEN",
    fileEnvName: "WAZUH_TOKEN_FILE",
    prompt: "Wazuh 5.0 enrollment token: ",
    minLen: 8,
    maxLen: 4096,
    label: "Enrollment token",
    macStat,
  });
}

function bashWaitConnectedBlock(): string {
  return [
    'echo "[6/6] Waiting for agent to connect to manager..."',
    "systemctl is-active --quiet wazuh-agent || {",
    "  journalctl -u wazuh-agent -n 20 --no-pager >&2 || true",
    '  die "wazuh-agent service failed to start."',
    "}",
    "for _ in $(seq 1 30); do",
    '  if grep -q "^status=\'connected\'" /var/ossec/var/run/wazuh-agentd.state 2>/dev/null; then',
    '    echo "[OK] Connected to Wazuh Manager:"',
    '    [ -s /var/ossec/etc/client.keys ] && awk \'{print "  Agent ID: " $1 " | Name: " $2}\' /var/ossec/etc/client.keys || true',
    "    if command -v needrestart >/dev/null 2>&1; then",
    '      echo "     Note: run \'sudo needrestart -r l\' to check whether any services need restarting."',
    "    fi",
    "    exit 0",
    "  fi",
    "  sleep 2",
    "done",
    "tail -n 20 /var/ossec/logs/ossec.log >&2 || true",
    'die "Agent did not reach connected state within 60s."',
  ].join("\n");
}

/** Raw Debian/Ubuntu APT installer script (starts with shebang, no self-deletion). */
export function linuxInstallScript(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = normalizeOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const isV5 = isWazuhV5Version(version);
  const pkg = version ? `wazuh-agent=${version}-1` : "wazuh-agent";
  const repoUrl = isV5
    ? "https://packages.wazuh.com/production/5.x/apt/"
    : "https://packages.wazuh.com/4.x/apt/";
  const ports = isV5 ? [1517] : [1515, 1514];

  const installEnv = isV5
    ? [
        'WAZUH_ENROLLMENT_TOKEN="$WAZUH_ENROLLMENT_TOKEN"',
        ...(opts.name ? [`WAZUH_AGENT_NAME='${opts.name}'`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP='${opts.group}'`] : []),
      ]
    : [
        'WAZUH_MANAGER="$WAZUH_MANAGER"',
        ...(opts.name ? [`WAZUH_AGENT_NAME='${opts.name}'`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP='${opts.group}'`] : []),
      ];

  const body = [
    `export WAZUH_MANAGER='${host}'`,
    ...(opts.name ? [`export WAZUH_AGENT_NAME='${opts.name}'`] : []),
    ...(opts.group ? [`export WAZUH_AGENT_GROUP='${opts.group}'`] : []),
    'echo "[1/6] Running preflight checks..."',
    '[ "$(id -u)" -eq 0 ] || die "Run this script as root or via sudo."',
    'command -v apt-get >/dev/null || die "apt-get not found. Use the RHEL / Rocky / Alma tab for RPM systems."',
    'PKG_STATUS=$(dpkg-query -W -f=\'${Status}\' wazuh-agent 2>/dev/null || true)',
    'if [ "$PKG_STATUS" = "install ok installed" ]; then',
    '  die "wazuh-agent is already installed. Use a dedicated upgrade procedure instead of fresh install."',
    "fi",
    ...(isV5 ? [bashTokenPromptBlock()] : []),
    'getent ahosts "$WAZUH_MANAGER" >/dev/null 2>&1 || die "DNS lookup failed for ${WAZUH_MANAGER}. Check DNS or use the Manager direct IP."',
    bashTcpCheckBlock(ports),
    'echo "[2/6] Installing prerequisites..."',
    "export DEBIAN_FRONTEND=noninteractive",
    "export NEEDRESTART_SUSPEND=1",
    "apt-get update -qq",
    "apt-get install -y -qq --no-upgrade curl gnupg ca-certificates apt-transport-https",
    'echo "[3/6] Downloading and verifying Wazuh GPG key fingerprint..."',
    bashGpgVerifyBlock(opts.gpgFpr),
    `echo "[4/6] Configuring Wazuh APT repository (${isV5 ? "5.x" : "4.x"})..."`,
    `echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] ${repoUrl} stable main" > "$WORK/wazuh.list"`,
    'install -o root -g root -m 644 "$WORK/wazuh.list" /etc/apt/sources.list.d/wazuh.list',
    "apt-get update -qq",
    `echo "[5/6] Installing ${pkg} and pinning package version..."`,
    `${installEnv.join(" ")} apt-get install -y ${pkg}`,
    ...(isV5 ? ["unset WAZUH_ENROLLMENT_TOKEN"] : []),
    "apt-mark hold wazuh-agent >/dev/null",
    "systemctl daemon-reload",
    "systemctl enable --now wazuh-agent",
    bashWaitConnectedBlock(),
  ].join("\n");

  return buildHardenedBashScript(body, "Wazuh agent installation");
}

/** Paste-safe hardened Debian/Ubuntu APT installer command. */
export function linuxInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const script = linuxInstallScript(host, version, options);
  return script ? wrapPasteableBash(script, "PACE_WAZUH_EOF") : null;
}

/** Raw RHEL / CentOS / Rocky / AlmaLinux installer script (starts with shebang, no self-deletion). */
export function rhelInstallScript(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = normalizeOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const isV5 = isWazuhV5Version(version);
  const pkg = version ? `wazuh-agent-${version}-1` : "wazuh-agent";
  const repoUrl = isV5
    ? "https://packages.wazuh.com/production/5.x/yum/"
    : "https://packages.wazuh.com/4.x/yum/";
  const ports = isV5 ? [1517] : [1515, 1514];

  const installEnv = isV5
    ? [
        'WAZUH_ENROLLMENT_TOKEN="$WAZUH_ENROLLMENT_TOKEN"',
        ...(opts.name ? [`WAZUH_AGENT_NAME='${opts.name}'`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP='${opts.group}'`] : []),
      ]
    : [
        'WAZUH_MANAGER="$WAZUH_MANAGER"',
        ...(opts.name ? [`WAZUH_AGENT_NAME='${opts.name}'`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP='${opts.group}'`] : []),
      ];

  const body = [
    `export WAZUH_MANAGER='${host}'`,
    ...(opts.name ? [`export WAZUH_AGENT_NAME='${opts.name}'`] : []),
    ...(opts.group ? [`export WAZUH_AGENT_GROUP='${opts.group}'`] : []),
    'echo "[1/6] Running preflight checks..."',
    '[ "$(id -u)" -eq 0 ] || die "Run this script as root or via sudo."',
    'PKG_MGR="$(command -v dnf || command -v yum || true)"',
    '[ -n "$PKG_MGR" ] || die "Neither dnf nor yum was found. Use the Ubuntu / Debian tab for APT systems."',
    'if rpm -q wazuh-agent >/dev/null 2>&1; then',
    '  die "wazuh-agent is already installed. Use a dedicated upgrade procedure instead of fresh install."',
    "fi",
    ...(isV5 ? [bashTokenPromptBlock()] : []),
    'getent ahosts "$WAZUH_MANAGER" >/dev/null 2>&1 || die "DNS lookup failed for ${WAZUH_MANAGER}. Check DNS or use the Manager direct IP."',
    bashTcpCheckBlock(ports),
    'echo "[2/6] Checking prerequisites..."',
    'command -v curl >/dev/null || "$PKG_MGR" install -y curl',
    'command -v gpg >/dev/null || "$PKG_MGR" install -y gnupg2',
    'echo "[3/6] Downloading and verifying Wazuh GPG key fingerprint..."',
    `WAZUH_GPG_FPR='${opts.gpgFpr}'`,
    'WORK="$(mktemp -d)"',
    'curl -fsSL --proto \'=https\' --proto-redir \'=https\' --tlsv1.2 https://packages.wazuh.com/key/GPG-KEY-WAZUH -o "$WORK/key.asc"',
    'mapfile -t FPRS < <(gpg --homedir "$WORK" --batch --show-keys --with-colons "$WORK/key.asc" | awk -F: \'$1=="pub"{p=1} $1=="fpr"&&p{print $10; p=0}\')',
    '[ "${#FPRS[@]}" -eq 1 ] || die "Expected exactly 1 primary key in GPG-KEY-WAZUH, got ${#FPRS[@]}."',
    '[ "${FPRS[0]}" = "$WAZUH_GPG_FPR" ] || die "GPG fingerprint mismatch: ${FPRS[0]}"',
    'rpm --import "$WORK/key.asc"',
    `echo "[4/6] Configuring Wazuh RPM repository (${isV5 ? "5.x" : "4.x"})..."`,
    `cat << 'EOF' > /etc/yum.repos.d/wazuh.repo
[wazuh]
gpgcheck=1
gpgkey=https://packages.wazuh.com/key/GPG-KEY-WAZUH
enabled=1
name=EL-$releasever - Wazuh
baseurl=${repoUrl}
protect=1
EOF`,
    `echo "[5/6] Installing and starting ${pkg}..."`,
    `${installEnv.join(" ")} "\${PKG_MGR}" install -y ${pkg}`,
    ...(isV5 ? ["unset WAZUH_ENROLLMENT_TOKEN"] : []),
    "systemctl daemon-reload",
    "systemctl enable --now wazuh-agent",
    bashWaitConnectedBlock(),
  ].join("\n");

  return buildHardenedBashScript(body, "Wazuh agent installation");
}

/** Paste-safe hardened RHEL / CentOS / Rocky / AlmaLinux installer command. */
export function rhelInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const script = rhelInstallScript(host, version, options);
  return script ? wrapPasteableBash(script, "PACE_WAZUH_EOF") : null;
}

/** Windows PowerShell MSI installer (requires exact version). */
export function windowsInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = normalizeOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const isV5 = isWazuhV5Version(version);
  const msiUrl = isV5
    ? `https://packages.wazuh.com/production/5.x/windows/wazuh-agent-${version}.msi`
    : `https://packages.wazuh.com/4.x/windows/wazuh-agent-${version}-1.msi`;
  const ports = isV5 ? "@(1517)" : "@(1515, 1514)";
  const args = isV5
    ? [
        `/i \`"$env:TEMP\\wazuh-agent.msi\`" /q WAZUH_ENROLLMENT_TOKEN=\`"$token\`"`,
        ...(opts.name ? [`WAZUH_AGENT_NAME=${opts.name}`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP=${opts.group}`] : []),
      ]
    : [
        `/i \`"$env:TEMP\\wazuh-agent.msi\`" /q WAZUH_MANAGER=${host}`,
        ...(opts.name ? [`WAZUH_AGENT_NAME=${opts.name}`] : []),
        ...(opts.group ? [`WAZUH_AGENT_GROUP=${opts.group}`] : []),
      ];

  const tokenBlock = isV5
    ? [
        '$secureToken = Read-Host -Prompt "Wazuh 5.0 enrollment token" -AsSecureString',
        "$tokenBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)",
        "try {",
        "  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenBstr)",
        "} finally {",
        "  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenBstr)",
        "}",
        "$token = $token.Trim()",
        'if ([string]::IsNullOrWhiteSpace($token)) { throw "Enrollment token cannot be empty." }',
        "if ($token.Length -lt 8 -or $token.Length -gt 4096 -or $token -notmatch '^[A-Za-z0-9._~+/=-]+$') { throw \"Enrollment token format is invalid.\" }",
      ]
    : [];

  return [
    "$ErrorActionPreference = 'Stop'",
    'Write-Host "[1/5] Checking Administrator privileges..."',
    "$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())",
    "if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {",
    '  throw "Please run PowerShell as Administrator before executing this script."',
    "}",
    ...tokenBlock,
    `Write-Host "[2/5] Checking TCP reachability to ${host}..."`,
    `foreach ($port in ${ports}) {`,
    `  $test = Test-NetConnection -ComputerName '${host}' -Port $port -WarningAction SilentlyContinue`,
    "  if (-not $test.TcpTestSucceeded) {",
    `    throw "Cannot reach TCP ${host}:$port. HTTP reverse proxies do NOT forward raw TCP ports. Check firewall rules or use the Manager direct IP."`,
    "  }",
    "}",
    `Write-Host "[3/5] Downloading wazuh-agent ${version} MSI..."`,
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    `Invoke-WebRequest -Uri "${msiUrl}" -OutFile "$env:TEMP\\wazuh-agent.msi"`,
    'Write-Host "[4/5] Installing Wazuh agent..."',
    `$proc = Start-Process msiexec.exe -Wait -PassThru -ArgumentList "${args.join(" ")}"`,
    ...(isV5 ? ["Remove-Variable token -ErrorAction SilentlyContinue"] : []),
    "if ($proc.ExitCode -ne 0) {",
    '  throw "msiexec failed with exit code $($proc.ExitCode)."',
    "}",
    'Write-Host "[5/5] Starting WazuhSvc and verifying enrollment..."',
    "Start-Service WazuhSvc",
    "$keysPath = 'C:\\Program Files (x86)\\ossec-agent\\client.keys'",
    "for ($i = 0; $i -lt 20; $i++) {",
    "  if ((Test-Path $keysPath) -and ((Get-Item $keysPath).Length -gt 0)) { break }",
    "  Start-Sleep -Seconds 2",
    "}",
    "if ((Get-Service WazuhSvc).Status -ne 'Running') {",
    '  throw "WazuhSvc is not running. Check Event Viewer and C:\\Program Files (x86)\\ossec-agent\\ossec.log."',
    "}",
    "if ((Test-Path $keysPath) -and ((Get-Item $keysPath).Length -gt 0)) {",
    '  Write-Host "[OK] Wazuh Agent is running and enrolled:"',
    "  Get-Content $keysPath | ForEach-Object { $p = $_ -split ' '; Write-Host \"  Agent ID: $($p[0]) | Name: $($p[1])\" }",
    "} else {",
    '  Write-Warning "WazuhSvc is running, but client.keys is still empty (enrollment pending)."',
    "  Get-Content 'C:\\Program Files (x86)\\ossec-agent\\ossec.log' -Tail 20 -ErrorAction SilentlyContinue",
    "}",
  ].join("\n");
}

/** Raw macOS PKG installer script (starts with shebang, no self-deletion). Requires exact version. */
export function macosInstallScript(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = normalizeOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const isV5 = isWazuhV5Version(version);
  const pkgSuffix = isV5 ? `${version}` : `${version}-1`;
  const pkgBase = isV5
    ? "https://packages.wazuh.com/production/5.x/macos"
    : "https://packages.wazuh.com/4.x/macos";
  const ports = isV5 ? [1517] : [1515, 1514];

  const envWrite = isV5
    ? [
        'printf \'WAZUH_ENROLLMENT_TOKEN=%s\\n\' "$WAZUH_ENROLLMENT_TOKEN" > /tmp/wazuh_envs',
        ...(opts.name ? [`echo "WAZUH_AGENT_NAME='${opts.name}'" >> /tmp/wazuh_envs`] : []),
        ...(opts.group ? [`echo "WAZUH_AGENT_GROUP='${opts.group}'" >> /tmp/wazuh_envs`] : []),
      ]
    : [
        `printf "WAZUH_MANAGER='%s'\\n" "$WAZUH_MANAGER" > /tmp/wazuh_envs`,
        ...(opts.name ? [`echo "WAZUH_AGENT_NAME='${opts.name}'" >> /tmp/wazuh_envs`] : []),
        ...(opts.group ? [`echo "WAZUH_AGENT_GROUP='${opts.group}'" >> /tmp/wazuh_envs`] : []),
      ];

  const body = [
    `export WAZUH_MANAGER='${host}'`,
    'echo "[1/5] Running preflight checks..."',
    '[ "$(id -u)" -eq 0 ] || die "Run this script as root or via sudo."',
    ...(isV5 ? [bashTokenPromptBlock(true)] : []),
    `for port in ${ports.join(" ")}; do`,
    '  nc -zw 5 "$WAZUH_MANAGER" "$port" >/dev/null 2>&1 || die "Cannot reach TCP ${WAZUH_MANAGER}:${port}."',
    "done",
    'echo "[2/5] Detecting CPU architecture and downloading PKG..."',
    '[ "$(uname -m)" = "arm64" ] && ARCH="arm64" || ARCH="intel64"',
    'WORK="$(mktemp -d)"',
    `curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 "${pkgBase}/wazuh-agent-${pkgSuffix}.\${ARCH}.pkg" -o "$WORK/wazuh-agent.pkg"`,
    'echo "[3/5] Writing enrollment variables and installing..."',
    "rm -f -- /tmp/wazuh_envs",
    "(umask 077 && set -C && : > /tmp/wazuh_envs)",
    "chmod 600 /tmp/wazuh_envs",
    ...envWrite,
    ...(isV5 ? ["unset WAZUH_ENROLLMENT_TOKEN"] : []),
    'installer -pkg "$WORK/wazuh-agent.pkg" -target /',
    "rm -f -- /tmp/wazuh_envs",
    'echo "[4/5] Starting wazuh-agent..."',
    "/Library/Ossec/bin/wazuh-control start",
    'echo "[5/5] Verifying connection..."',
    "for _ in $(seq 1 30); do",
    '  if grep -q "^status=\'connected\'" /Library/Ossec/var/run/wazuh-agentd.state 2>/dev/null; then',
    '    echo "[OK] Connected to Wazuh Manager:"',
    '    [ -s /Library/Ossec/etc/client.keys ] && awk \'{print "  Agent ID: " $1 " | Name: " $2}\' /Library/Ossec/etc/client.keys || true',
    "    exit 0",
    "  fi",
    "  sleep 2",
    "done",
    "tail -n 20 /Library/Ossec/logs/ossec.log >&2 || true",
    'die "Agent did not reach connected state within 60s."',
  ].join("\n");

  return buildHardenedBashScript(body, "Wazuh agent installation", ["rm -f -- /tmp/wazuh_envs"]);
}

/** Paste-safe hardened macOS PKG installer command. */
export function macosInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const script = macosInstallScript(host, version, options);
  return script ? wrapPasteableBash(script, "PACE_WAZUH_EOF") : null;
}

export interface MetricsCollectorOptions {
  ingestUrl?: string;
}

const INGEST_URL_PATTERN = /^https?:\/\/[A-Za-z0-9._:/-]+$/;

/** Embedded copy of infra/wazuh/metrics-collector.sh (LF line endings) to avoid fetching remote main at install time. */
export const METRICS_COLLECTOR_SCRIPT: string = [
  "#!/usr/bin/env bash",
  "# Prints one marked JSON line (SOC_METRICS {...}) of CPU, memory and disk usage (max % across / and /var/lib/docker or PACE_METRICS_DISK_PATHS).",
  "# If any value cannot be measured it prints nothing and exits non-zero: no made-up numbers.",
  "set -euo pipefail",
  "export LC_ALL=C",
  "",
  "PROC_ROOT=\"${PROC_ROOT:-/proc}\"",
  "ENV_FILE=\"${PACE_METRICS_ENV:-/etc/pace-metrics.env}\"",
  "",
  "read_env_key() {",
  "  local key=\"$1\" line value",
  "  [ -r \"$ENV_FILE\" ] || return 0",
  "  line=\"$(grep -E \"^${key}=\" \"$ENV_FILE\" | tail -n 1 || true)\"",
  "  value=\"${line#*=}\"",
  "  value=\"${value%$'\\r'}\"",
  "  if [[ \"$value\" == \\\"*\\\" && \"$value\" == *\\\" ]]; then",
  "    value=\"${value:1:${#value}-2}\"",
  "  elif [[ \"$value\" == \\'*\\' && \"$value\" == *\\' ]]; then",
  "    value=\"${value:1:${#value}-2}\"",
  "  fi",
  "  printf '%s' \"$value\"",
  "}",
  "",
  "# Prints \"<total> <idle>\" jiffies. Guest time is already included in user/nice.",
  "cpu_sample() {",
  "  awk '/^cpu / { total = 0; for (i = 2; i <= 9 && i <= NF; i++) total += $i; printf \"%.0f %.0f\\n\", total, $5 + $6; exit }' \"$PROC_ROOT/stat\"",
  "}",
  "",
  "read -r total1 idle1 <<<\"$(cpu_sample)\"",
  "sleep 0.5",
  "read -r total2 idle2 <<<\"$(cpu_sample)\"",
  "cpu=$(awk -v t=\"$((total2 - total1))\" -v i=\"$((idle2 - idle1))\" \\",
  "  'BEGIN { if (t <= 0) exit 1; v = 100 * (t - i) / t; if (v < 0) v = 0; if (v > 100) v = 100; printf \"%.1f\", v }')",
  "",
  "memory=$(awk '/^MemTotal:/ { total = $2 } /^MemAvailable:/ { available = $2; seen = 1 }",
  "  END { if (total <= 0 || !seen) exit 1; printf \"%.1f\", 100 * (total - available) / total }' \"$PROC_ROOT/meminfo\")",
  "",
  "# Measure max % used across configured mount paths (defaults to / and /var/lib/docker if present).",
  "DISK_PATHS_RAW=\"${PACE_METRICS_DISK_PATHS:-$(read_env_key PACE_METRICS_DISK_PATHS)}\"",
  "disk_paths=()",
  "if [ -n \"$DISK_PATHS_RAW\" ]; then",
  "  IFS=', ' read -r -a disk_paths <<<\"$DISK_PATHS_RAW\"",
  "else",
  "  disk_paths=(/)",
  "  [ -d /var/lib/docker ] && disk_paths+=(/var/lib/docker)",
  "fi",
  "",
  "storage=\"\"",
  "for mount_path in \"${disk_paths[@]}\"; do",
  "  [ -n \"$mount_path\" ] && [ -e \"$mount_path\" ] || continue",
  "  # Count from the right: filesystem names may contain spaces.",
  "  pct=$(df -P \"$mount_path\" 2>/dev/null | awk 'NR == 2 { v = $(NF - 1); sub(/%$/, \"\", v); print v }' || true)",
  "  if [[ $pct =~ ^([0-9]{1,2}(\\.[0-9]+)?|100(\\.0+)?)$ ]]; then",
  "    if [ -z \"$storage\" ] || awk -v a=\"$pct\" -v b=\"$storage\" 'BEGIN { exit !(a + 0 > b + 0) }'; then",
  "      storage=\"$pct\"",
  "    fi",
  "  fi",
  "done",
  "",
  "for value in \"$cpu\" \"$memory\" \"$storage\"; do",
  "  if ! [[ $value =~ ^([0-9]{1,2}(\\.[0-9]+)?|100(\\.0+)?)$ ]]; then",
  "    echo \"metrics-collector: could not read a numeric value\" >&2",
  "    exit 1",
  "  fi",
  "done",
  "",
  "# JSON escaping: drop control characters, then escape backslashes and quotes.",
  "host=$(hostname | tr -d '\\000-\\037\\177')",
  "host=${host//\\\\/\\\\\\\\}",
  "host=${host//\\\"/\\\\\\\"}",
  "",
  "printf 'SOC_METRICS {\"soc_metrics\":{\"hostname\":\"%s\",\"cpu\":%s,\"memory\":%s,\"storage\":%s,\"timestamp\":\"%s\"}}\\n' \\",
  "  \"$host\" \"$cpu\" \"$memory\" \"$storage\" \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"",
  "",
  "# Optional direct HTTPS push to PACE IT Central (/api/soc/metrics/ingest)",
  "# Works cleanly on both Wazuh 5.0 and 4.x without custom Engine decoders.",
  "PACE_METRICS_URL=\"${PACE_METRICS_URL:-$(read_env_key PACE_METRICS_URL)}\"",
  "PACE_METRICS_TOKEN=\"${PACE_METRICS_TOKEN:-$(read_env_key PACE_METRICS_TOKEN)}\"",
  "CLIENT_KEYS=\"${WAZUH_CLIENT_KEYS:-/var/ossec/etc/client.keys}\"",
  "STRICT=\"${PACE_METRICS_STRICT:-0}\"",
  "",
  "agent_id=\"\"",
  "agent_name=\"\"",
  "if [ -r \"$CLIENT_KEYS\" ]; then",
  "  read -r agent_id agent_name _ < <(awk 'NF >= 2 { print $1, $2; exit }' \"$CLIENT_KEYS\" || true) || true",
  "fi",
  "agent_id=\"$(printf '%s' \"${agent_id:-}\" | tr -cd '0-9')\"",
  "agent_name=\"$(printf '%s' \"${agent_name:-}\" | tr -d '\\000-\\037\\177')\"",
  "agent_name=\"${agent_name//\\\\/\\\\\\\\}\"",
  "agent_name=\"${agent_name//\\\"/\\\\\\\"}\"",
  "",
  "if [ -z \"$PACE_METRICS_URL\" ]; then",
  "  if [ \"$STRICT\" = \"1\" ]; then",
  "    echo \"metrics-collector: PACE_METRICS_URL is missing or unreadable\" >&2",
  "    exit 1",
  "  fi",
  "  exit 0",
  "fi",
  "if [ -z \"$PACE_METRICS_TOKEN\" ]; then",
  "  if [ \"$STRICT\" = \"1\" ]; then",
  "    echo \"metrics-collector: PACE_METRICS_TOKEN is missing or unreadable\" >&2",
  "    exit 1",
  "  fi",
  "  exit 0",
  "fi",
  "if [ -z \"$agent_id\" ]; then",
  "  if [ \"$STRICT\" = \"1\" ]; then",
  "    echo \"metrics-collector: agent ID is missing or client.keys is empty\" >&2",
  "    exit 1",
  "  fi",
  "  exit 0",
  "fi",
  "if ! command -v curl >/dev/null 2>&1; then",
  "  if [ \"$STRICT\" = \"1\" ]; then",
  "    echo \"metrics-collector: curl is not installed\" >&2",
  "    exit 1",
  "  fi",
  "  exit 0",
  "fi",
  "",
  "ts=\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"",
  "payload=\"$(printf '{\"agentId\":\"%s\",\"agentName\":\"%s\",\"hostname\":\"%s\",\"cpu\":%s,\"memory\":%s,\"storage\":%s,\"timestamp\":\"%s\"}' \\",
  "  \"$agent_id\" \"$agent_name\" \"$host\" \"$cpu\" \"$memory\" \"$storage\" \"$ts\")\"",
  "curl_tls_args=()",
  "case \"$PACE_METRICS_URL\" in",
  "  https://*) curl_tls_args=(--proto '=https' --proto-redir '=https' --tlsv1.2) ;;",
  "esac",
  "",
  "if [ \"$STRICT\" = \"1\" ]; then",
  "  code=\"$(printf 'header = \"Authorization: Bearer %s\"\\n' \"$PACE_METRICS_TOKEN\" |",
  "    curl -K - -sS ${curl_tls_args[@]+\"${curl_tls_args[@]}\"} -m 10 -o /dev/null -w '%{http_code}' -X POST \\",
  "      -H \"Content-Type: application/json\" --data-binary \"$payload\" \"$PACE_METRICS_URL\")\" || code=\"000\"",
  "  case \"$code\" in",
  "    2[0-9][0-9]) ;;",
  "    *)",
  "      echo \"metrics-collector: push failed (HTTP ${code})\" >&2",
  "      exit 1",
  "      ;;",
  "  esac",
  "else",
  "  printf 'header = \"Authorization: Bearer %s\"\\n' \"$PACE_METRICS_TOKEN\" |",
  "    curl -K - -fsS ${curl_tls_args[@]+\"${curl_tls_args[@]}\"} -m 5 -X POST \\",
  "      -H \"Content-Type: application/json\" --data-binary \"$payload\" \\",
  "      \"$PACE_METRICS_URL\" >/dev/null 2>&1 || true",
  "fi",
  "",
].join("\n");

/** Raw Linux host metrics collector setup script (starts with shebang, no self-deletion). */
export function linuxMetricsCollectorScript(options?: MetricsCollectorOptions): string | null {
  const ingestUrl = options?.ingestUrl?.trim() || undefined;
  if (ingestUrl && !INGEST_URL_PATTERN.test(ingestUrl)) return null;

  const hasDirectIngest = Boolean(ingestUrl);
  const envWriteBlock = [
    ...bashReadAndValidateTokenBlock({
      varName: "PACE_METRICS_TOKEN",
      fileEnvName: "PACE_METRICS_TOKEN_FILE",
      prompt: "PACE metrics ingest token: ",
      minLen: 16,
      maxLen: 256,
      label: "Metrics ingest token",
    }).split("\n"),
    `PACE_METRICS_URL='${ingestUrl}'`,
    'printf \'PACE_METRICS_URL=%s\\nPACE_METRICS_TOKEN=%s\\n\' "$PACE_METRICS_URL" "$PACE_METRICS_TOKEN" > "$WORK/pace-metrics.env"',
    "unset PACE_METRICS_TOKEN",
  ];

  const body = [
    'echo "[1/4] Checking prerequisites..."',
    '[ "$(id -u)" -eq 0 ] || die "Run this script as root or via sudo."',
    '[ -d /var/ossec ] && id wazuh >/dev/null 2>&1 || die "wazuh-agent is not installed (/var/ossec or user \'wazuh\' missing). Run Step 1 FIRST."',
    'command -v curl >/dev/null || die "curl is required. Install curl and re-run."',
    'echo "[2/4] Preparing /var/ossec/wodles..."',
    "install -d -o root -g wazuh -m 750 /var/ossec/wodles",
    'echo "[3/4] Writing and validating embedded metrics-collector.sh..."',
    'WORK="$(mktemp -d)"',
    'cat << \'PACE_COLLECTOR_SCRIPT_EOF\' > "$WORK/metrics-collector.sh"',
    METRICS_COLLECTOR_SCRIPT.trimEnd(),
    "PACE_COLLECTOR_SCRIPT_EOF",
    '[ -s "$WORK/metrics-collector.sh" ] && [ "$(head -n 1 "$WORK/metrics-collector.sh")" = "#!/usr/bin/env bash" ] || die "Embedded metrics-collector.sh is empty or invalid."',
    'install -o root -g wazuh -m 750 "$WORK/metrics-collector.sh" /var/ossec/wodles/metrics-collector.sh',
    ...(hasDirectIngest
      ? [
          '[ -s /var/ossec/etc/client.keys ] || die "/var/ossec/etc/client.keys is empty. Ensure the agent is enrolled (Step 1) first."',
          ...envWriteBlock,
          'install -o root -g wazuh -m 640 "$WORK/pace-metrics.env" /etc/pace-metrics.env',
          'cat << \'PACE_SVC_EOF\' > /etc/systemd/system/pace-metrics.service',
          "[Unit]",
          "Description=PACE IT Central Host Metrics Collector",
          "After=network-online.target wazuh-agent.service",
          "Wants=network-online.target",
          "",
          "[Service]",
          "Type=oneshot",
          "User=wazuh",
          "Group=wazuh",
          "Environment=PACE_METRICS_STRICT=1",
          "NoNewPrivileges=yes",
          "ProtectSystem=strict",
          "ProtectHome=yes",
          "PrivateTmp=yes",
          "PrivateDevices=yes",
          "ProtectKernelTunables=yes",
          "ProtectKernelModules=yes",
          "ProtectControlGroups=yes",
          "RestrictSUIDSGID=yes",
          "LockPersonality=yes",
          "CapabilityBoundingSet=",
          "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX",
          "ReadOnlyPaths=/var/ossec/etc/client.keys /etc/pace-metrics.env",
          "ExecStart=/var/ossec/wodles/metrics-collector.sh",
          "PACE_SVC_EOF",
          'cat << \'PACE_TMR_EOF\' > /etc/systemd/system/pace-metrics.timer',
          "[Unit]",
          "Description=Run PACE Host Metrics Collector every 60 seconds",
          "",
          "[Timer]",
          "OnBootSec=15s",
          "OnUnitActiveSec=60s",
          "Unit=pace-metrics.service",
          "Persistent=true",
          "",
          "[Install]",
          "WantedBy=timers.target",
          "PACE_TMR_EOF",
          "systemctl daemon-reload",
          "systemctl enable --now pace-metrics.timer",
          'echo "[4/4] Verifying SOC_METRICS output and systemd sandbox delivery to PACE IT Central..."',
          'OUTPUT="$(su -s /bin/bash wazuh -c \'PACE_METRICS_STRICT=1 /var/ossec/wodles/metrics-collector.sh\')"',
          'case "$OUTPUT" in',
          '  "SOC_METRICS "*)',
          "    if ! systemctl start pace-metrics.service; then",
          "      journalctl -u pace-metrics.service -n 20 --no-pager >&2 || true",
          '      die "pace-metrics.service failed inside systemd sandbox (see journalctl output above)."',
          "    fi",
          '    echo "[OK] Verified & delivered metrics through systemd sandbox: $OUTPUT"',
          '    echo "     Timer active: systemctl status pace-metrics.timer (runs every 60s)"',
          "    ;;",
          "  *)",
          '    die "Unexpected metrics-collector.sh output: $OUTPUT"',
          "    ;;",
          "esac",
        ]
      : [
          'echo "[4/4] Verifying SOC_METRICS JSON output..."',
          'OUTPUT="$(/var/ossec/wodles/metrics-collector.sh)"',
          'case "$OUTPUT" in',
          '  "SOC_METRICS "*)',
          '    echo "[OK] Verified metrics output: $OUTPUT"',
          '    echo "     Next: assign the \'PACE Metrics Wodle\' template in Groups & Config and restart wazuh-agent."',
          "    ;;",
          "  *)",
          '    die "Unexpected metrics-collector.sh output: $OUTPUT"',
          "    ;;",
          "esac",
        ]),
  ].join("\n");

  return buildHardenedBashScript(body, "PACE metrics collector setup");
}

/** Paste-safe hardened PACE Linux host metrics collector setup command. */
export function linuxMetricsCollectorCommand(options?: MetricsCollectorOptions): string | null {
  const script = linuxMetricsCollectorScript(options);
  return script ? wrapPasteableBash(script, "PACE_METRICS_EOF") : null;
}

/** Optional PACE Windows PowerShell host metrics collector (Scheduled Task every 60s). */
export function windowsMetricsCollectorCommand(options?: MetricsCollectorOptions): string | null {
  const ingestUrl = options?.ingestUrl?.trim() || undefined;
  if (!ingestUrl) return null;
  if (!INGEST_URL_PATTERN.test(ingestUrl)) return null;

  return [
    "$ErrorActionPreference = 'Stop'",
    'Write-Host "[1/4] Checking Administrator privileges and Wazuh enrollment..."',
    "$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())",
    "if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {",
    '  throw "Please run PowerShell as Administrator before executing this script."',
    "}",
    "$keysPath = 'C:\\Program Files (x86)\\ossec-agent\\client.keys'",
    "if (-not (Test-Path $keysPath) -or ((Get-Item $keysPath).Length -eq 0)) {",
    '  throw "Wazuh agent is not enrolled yet ($keysPath missing/empty). Run Step 1 FIRST."',
    "}",
    '$secureToken = Read-Host -Prompt "PACE metrics ingest token" -AsSecureString',
    "$tokenBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)",
    "try {",
    "  $ingestToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenBstr)",
    "} finally {",
    "  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenBstr)",
    "}",
    "$ingestToken = $ingestToken.Trim()",
    'if ([string]::IsNullOrWhiteSpace($ingestToken)) { throw "Metrics ingest token cannot be empty." }',
    "if ($ingestToken.Length -lt 16 -or $ingestToken.Length -gt 256 -or $ingestToken -notmatch '^[A-Za-z0-9._~+/=-]+$') { throw \"Metrics ingest token contains invalid characters.\" }",
    'Write-Host "[2/4] Writing pace-metrics.ps1 collector script..."',
    "$scriptDir = 'C:\\Program Files (x86)\\ossec-agent'",
    "$scriptPath = Join-Path $scriptDir 'pace-metrics.ps1'",
    "$collectorCode = @'",
    "param([switch]$Strict)",
    "$ErrorActionPreference = 'Stop'",
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    `$ingestUrl = '${ingestUrl}'`,
    "$ingestToken = '__PACE_METRICS_TOKEN__'",
    "$keysPath = 'C:\\Program Files (x86)\\ossec-agent\\client.keys'",
    "$firstLine = (Get-Content $keysPath | Where-Object { $_.Trim().Length -gt 0 } | Select-Object -First 1)",
    "if (-not $firstLine) { if ($Strict) { throw 'client.keys is empty.' }; exit 0 }",
    "$parts = $firstLine -split '\\s+'",
    "$agentId = ($parts[0] -replace '[^0-9]', '')",
    "$agentName = $parts[1]",
    "if (-not $agentId) { if ($Strict) { throw 'Invalid agentId in client.keys.' }; exit 0 }",
    "$cpuSample = $null",
    "try {",
    "  $cpuSample = (Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples 1).CounterSamples[0].CookedValue",
    "} catch {",
    "  $cpuSample = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average",
    "}",
    "$os = Get-CimInstance Win32_OperatingSystem",
    "$memPct = if ($os.TotalVisibleMemorySize -gt 0) { (($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / $os.TotalVisibleMemorySize) * 100 } else { $null }",
    "$disk = Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='C:'\"",
    "$diskPct = if ($disk -and $disk.Size -gt 0) { (($disk.Size - $disk.FreeSpace) / $disk.Size) * 100 } else { $null }",
    "$payload = @{",
    "  agentId = $agentId",
    "  agentName = $agentName",
    "  hostname = $env:COMPUTERNAME",
    "  cpu = if ($null -ne $cpuSample) { [math]::Round([double]$cpuSample, 1) } else { $null }",
    "  memory = if ($null -ne $memPct) { [math]::Round([double]$memPct, 1) } else { $null }",
    "  storage = if ($null -ne $diskPct) { [math]::Round([double]$diskPct, 1) } else { $null }",
    "  timestamp = (Get-Date).ToUniversalTime().ToString('o')",
    "} | ConvertTo-Json -Compress",
    "try {",
    "  Invoke-RestMethod -Method Post -Uri $ingestUrl -Headers @{ Authorization = \"Bearer $ingestToken\" } -ContentType 'application/json' -Body $payload -TimeoutSec 10 | Out-Null",
    '  Write-Output "SOC_METRICS $payload"',
    "} catch {",
    "  if ($Strict) { throw $_ }",
    "}",
    "'@.Replace('__PACE_METRICS_TOKEN__', $ingestToken)",
    "New-Item -ItemType File -Path $scriptPath -Force | Out-Null",
    'icacls $scriptPath /inheritance:r /grant:r "SYSTEM:(RX)" "Administrators:(F)" | Out-Null',
    'if ($LASTEXITCODE -ne 0) { throw "Failed to restrict ACL on $scriptPath." }',
    "Set-Content -Path $scriptPath -Value $collectorCode -Encoding UTF8",
    "Remove-Variable ingestToken -ErrorAction SilentlyContinue",
    'Write-Host "[3/4] Registering Scheduled Task PACE-Host-Metrics (every 60s)..."',
    "$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument \"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `\"$scriptPath`\" -Strict\"",
    "$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)",
    "$principalTask = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
    "$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries",
    "Register-ScheduledTask -TaskName 'PACE-Host-Metrics' -Action $action -Trigger $trigger -Principal $principalTask -Settings $settings -Force | Out-Null",
    'Write-Host "[4/4] Verifying live delivery to PACE IT Central..."',
    "& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $scriptPath -Strict",
    'Write-Host "[OK] PACE-Host-Metrics task is active (runs every 60s)."',
  ].join("\n");
}

/** Raw macOS host metrics collector setup script (starts with shebang, no self-deletion). */
export function macosMetricsCollectorScript(options?: MetricsCollectorOptions): string | null {
  const ingestUrl = options?.ingestUrl?.trim() || undefined;
  if (!ingestUrl) return null;
  if (!INGEST_URL_PATTERN.test(ingestUrl)) return null;

  const envWriteBlock = [
    ...bashReadAndValidateTokenBlock({
      varName: "PACE_METRICS_TOKEN",
      fileEnvName: "PACE_METRICS_TOKEN_FILE",
      prompt: "PACE metrics ingest token: ",
      minLen: 16,
      maxLen: 256,
      label: "Metrics ingest token",
      macStat: true,
    }).split("\n"),
    `PACE_METRICS_URL='${ingestUrl}'`,
    'printf \'PACE_METRICS_URL=%s\\nPACE_METRICS_TOKEN=%s\\n\' "$PACE_METRICS_URL" "$PACE_METRICS_TOKEN" > /etc/pace-metrics.env',
    "unset PACE_METRICS_TOKEN",
  ];

  const body = [
    'echo "[1/4] Checking prerequisites..."',
    '[ "$(id -u)" -eq 0 ] || die "Run this script as root or via sudo."',
    '[ -s /Library/Ossec/etc/client.keys ] || die "Wazuh agent is not enrolled yet (/Library/Ossec/etc/client.keys missing/empty). Run Step 1 FIRST."',
    'command -v curl >/dev/null || die "curl is required."',
    'echo "[2/4] Writing /Library/Ossec/wodles/metrics-collector.sh and /etc/pace-metrics.env..."',
    "install -d -m 750 /Library/Ossec/wodles",
    "cat << 'PACE_MAC_SCRIPT_EOF' > /Library/Ossec/wodles/metrics-collector.sh",
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "export LC_ALL=C",
    'ENV_FILE="/etc/pace-metrics.env"',
    "read_env_key() {",
    '  local key="$1" line value',
    '  [ -r "$ENV_FILE" ] || return 0',
    '  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"',
    '  value="${line#*=}"',
    '  value="${value%$\'\\r\'}"',
    '  if [[ "$value" == \\"*\\" && "$value" == *\\" ]]; then',
    '    value="${value:1:${#value}-2}"',
    '  elif [[ "$value" == \\\'*\\\' && "$value" == *\\\' ]]; then',
    '    value="${value:1:${#value}-2}"',
    "  fi",
    '  printf \'%s\' "$value"',
    "}",
    'PACE_METRICS_URL="${PACE_METRICS_URL:-$(read_env_key PACE_METRICS_URL)}"',
    'PACE_METRICS_TOKEN="${PACE_METRICS_TOKEN:-$(read_env_key PACE_METRICS_TOKEN)}"',
    'CLIENT_KEYS="${WAZUH_CLIENT_KEYS:-/Library/Ossec/etc/client.keys}"',
    'STRICT="${PACE_METRICS_STRICT:-0}"',
    'agent_id=""',
    'agent_name=""',
    'if [ -r "$CLIENT_KEYS" ]; then',
    '  read -r agent_id agent_name _ < <(awk \'NF >= 2 { print $1, $2; exit }\' "$CLIENT_KEYS" || true) || true',
    "fi",
    'agent_id="$(printf \'%s\' "${agent_id:-}" | tr -cd \'0-9\')"',
    'agent_name="$(printf \'%s\' "${agent_name:-}" | tr -d \'\\000-\\037\\177\')"',
    'agent_name="${agent_name//\\\\/\\\\\\\\}"',
    'agent_name="${agent_name//\\"/\\\\\\"}"',
    'if [ -z "$PACE_METRICS_URL" ]; then',
    '  if [ "$STRICT" = "1" ]; then echo "metrics-collector: PACE_METRICS_URL is missing or unreadable" >&2; exit 1; fi',
    "  exit 0",
    "fi",
    'if [ -z "$PACE_METRICS_TOKEN" ]; then',
    '  if [ "$STRICT" = "1" ]; then echo "metrics-collector: PACE_METRICS_TOKEN is missing or unreadable" >&2; exit 1; fi',
    "  exit 0",
    "fi",
    'if [ -z "$agent_id" ]; then',
    '  if [ "$STRICT" = "1" ]; then echo "metrics-collector: agent ID is missing or client.keys is empty" >&2; exit 1; fi',
    "  exit 0",
    "fi",
    "if ! command -v curl >/dev/null 2>&1; then",
    '  if [ "$STRICT" = "1" ]; then echo "metrics-collector: curl is not installed" >&2; exit 1; fi',
    "  exit 0",
    "fi",
    'cpu="$(top -l 2 -n 0 | awk \'/CPU usage/ { u=$3; s=$5; sub(/%/,"",u); sub(/%/,"",s); val=u+s } END { printf "%.1f", val }\')"',
    'mem_total="$(sysctl -n hw.memsize)"',
    'mem="$(vm_stat | awk -v total="$mem_total" \'/Pages active|Pages wired down|Pages occupied by compressor/ { gsub(/\\./,"",$NF); used+=$NF } /page size of/ { ps=$(NF-1) } END { if (total>0 && ps>0) printf "%.1f", (used*ps*100)/total; else print "0.0" }\')"',
    'disk="$(df -P / | awk \'NR == 2 { v=$(NF-1); sub(/%/,"",v); print v }\')"',
    'host="$(hostname | tr -d \'\\000-\\037\\177\')"',
    'host="${host//\\\\/\\\\\\\\}"',
    'host="${host//\\"/\\\\\\"}"',
    'ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"',
    'payload="$(printf \'{"agentId":"%s","agentName":"%s","hostname":"%s","cpu":%s,"memory":%s,"storage":%s,"timestamp":"%s"}\' "$agent_id" "$agent_name" "$host" "$cpu" "$mem" "$disk" "$ts")"',
    'printf \'SOC_METRICS %s\\n\' "$payload"',
    "curl_tls_args=()",
    'case "$PACE_METRICS_URL" in',
    "  https://*) curl_tls_args=(--proto '=https' --proto-redir '=https' --tlsv1.2) ;;",
    "esac",
    'if [ "$STRICT" = "1" ]; then',
    '  code="$(printf \'header = "Authorization: Bearer %s"\\n\' "$PACE_METRICS_TOKEN" |',
    '    curl -K - -sS ${curl_tls_args[@]+"${curl_tls_args[@]}"} -m 10 -o /dev/null -w \'%{http_code}\' -X POST \\',
    '      -H "Content-Type: application/json" --data-binary "$payload" "$PACE_METRICS_URL")" || code="000"',
    '  case "$code" in',
    "    2[0-9][0-9]) ;;",
    "    *)",
    '      echo "metrics-collector: push failed (HTTP ${code})" >&2',
    "      exit 1",
    "      ;;",
    "  esac",
    "else",
    '  printf \'header = "Authorization: Bearer %s"\\n\' "$PACE_METRICS_TOKEN" |',
    '    curl -K - -fsS ${curl_tls_args[@]+"${curl_tls_args[@]}"} -m 5 -X POST \\',
    '      -H "Content-Type: application/json" --data-binary "$payload" \\',
    '      "$PACE_METRICS_URL" >/dev/null 2>&1 || true',
    "fi",
    "PACE_MAC_SCRIPT_EOF",
    "chmod 750 /Library/Ossec/wodles/metrics-collector.sh",
    ...envWriteBlock,
    "chmod 640 /etc/pace-metrics.env",
    'echo "[3/4] Installing LaunchDaemon vn.edu.pace.metrics (every 60s)..."',
    "cat << 'PACE_MAC_PLIST_EOF' > /Library/LaunchDaemons/vn.edu.pace.metrics.plist",
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    "  <key>Label</key><string>vn.edu.pace.metrics</string>",
    "  <key>ProgramArguments</key><array><string>/Library/Ossec/wodles/metrics-collector.sh</string></array>",
    "  <key>EnvironmentVariables</key><dict><key>PACE_METRICS_STRICT</key><string>1</string></dict>",
    "  <key>StartInterval</key><integer>60</integer>",
    "  <key>RunAtLoad</key><true/>",
    "</dict></plist>",
    "PACE_MAC_PLIST_EOF",
    "launchctl unload /Library/LaunchDaemons/vn.edu.pace.metrics.plist 2>/dev/null || true",
    "launchctl load /Library/LaunchDaemons/vn.edu.pace.metrics.plist",
    'echo "[4/4] Verifying live delivery to PACE IT Central..."',
    'OUTPUT="$(PACE_METRICS_STRICT=1 /Library/Ossec/wodles/metrics-collector.sh)"',
    'echo "[OK] Verified & delivered metrics to PACE IT Central: $OUTPUT"',
  ].join("\n");

  return buildHardenedBashScript(body, "PACE macOS metrics collector setup");
}

/** Paste-safe hardened PACE macOS host metrics collector setup command. */
export function macosMetricsCollectorCommand(options?: MetricsCollectorOptions): string | null {
  const script = macosMetricsCollectorScript(options);
  return script ? wrapPasteableBash(script, "PACE_METRICS_MAC_EOF") : null;
}
