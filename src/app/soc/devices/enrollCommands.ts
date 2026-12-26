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

/** Null until the host is valid. Without a version the latest 4.x package is installed. */
export function linuxInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const pkg = version ? `wazuh-agent=${version}-1` : "wazuh-agent";
  const envParts = [`WAZUH_MANAGER='${host}'`];
  if (opts.name) envParts.push(`WAZUH_AGENT_NAME='${opts.name}'`);
  if (opts.group) envParts.push(`WAZUH_AGENT_GROUP='${opts.group}'`);
  return [
    "curl -s https://packages.wazuh.com/key/GPG-KEY-WAZUH | sudo gpg --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import",
    "sudo chmod 644 /usr/share/keyrings/wazuh.gpg",
    'echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/4.x/apt/ stable main" | sudo tee /etc/apt/sources.list.d/wazuh.list',
    "sudo apt-get update",
    `sudo ${envParts.join(" ")} apt-get install -y ${pkg}`,
    "sudo systemctl daemon-reload",
    "sudo systemctl enable --now wazuh-agent",
  ].join("\n");
}

/** RHEL / CentOS / Rocky / AlmaLinux (RPM/YUM/DNF). */
export function rhelInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const pkg = version ? `wazuh-agent-${version}-1` : "wazuh-agent";
  const envParts = [`WAZUH_MANAGER='${host}'`];
  if (opts.name) envParts.push(`WAZUH_AGENT_NAME='${opts.name}'`);
  if (opts.group) envParts.push(`WAZUH_AGENT_GROUP='${opts.group}'`);
  return [
    "sudo rpm --import https://packages.wazuh.com/key/GPG-KEY-WAZUH",
    `cat << 'EOF' | sudo tee /etc/yum.repos.d/wazuh.repo
[wazuh]
gpgcheck=1
gpgkey=https://packages.wazuh.com/key/GPG-KEY-WAZUH
enabled=1
name=EL-$releasever - Wazuh
baseurl=https://packages.wazuh.com/4.x/yum/
protect=1
EOF`,
    `sudo ${envParts.join(" ")} yum install -y ${pkg}`,
    "sudo systemctl daemon-reload",
    "sudo systemctl enable --now wazuh-agent",
  ].join("\n");
}

/** The MSI download URL names an exact release, so a version is required. */
export function windowsInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const args = [`/i $env:TEMP\\wazuh-agent.msi /q WAZUH_MANAGER=${host}`];
  if (opts.name) args.push(`WAZUH_AGENT_NAME=${opts.name}`);
  if (opts.group) args.push(`WAZUH_AGENT_GROUP=${opts.group}`);
  return [
    `Invoke-WebRequest -Uri https://packages.wazuh.com/4.x/windows/wazuh-agent-${version}-1.msi -OutFile $env:TEMP\\wazuh-agent.msi`,
    `Start-Process msiexec.exe -Wait -ArgumentList "${args.join(" ")}"`,
    "NET START WazuhSvc",
  ].join("\n");
}

/** macOS PKG installer (Apple Silicon or Intel). Requires exact version. */
export function macosInstallCommand(host: string, version: string, options?: EnrollOptions): string | null {
  const opts = validateOptions(options);
  if (!opts || !isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  const envParts = [`WAZUH_MANAGER='${host}'`];
  if (opts.name) envParts.push(`WAZUH_AGENT_NAME='${opts.name}'`);
  if (opts.group) envParts.push(`WAZUH_AGENT_GROUP='${opts.group}'`);
  return [
    `curl -so /tmp/wazuh-agent.pkg https://packages.wazuh.com/4.x/macos/wazuh-agent-${version}-1.arm64.pkg`,
    `# For Intel Macs replace arm64 with intel64 in the URL above`,
    `echo "${envParts.join(" ")}" > /tmp/wazuh_envs`,
    "sudo installer -pkg /tmp/wazuh-agent.pkg -target /",
    "sudo /Library/Ossec/bin/wazuh-control start",
  ].join("\n");
}

/** Optional PACE Linux host metrics collector setup (feeds rule IDs 100010-100016). */
export function linuxMetricsCollectorCommand(): string {
  return [
    "sudo curl -fsSL https://raw.githubusercontent.com/kensuben/pace-it-central/main/infra/wazuh/metrics-collector.sh -o /var/ossec/wodles/metrics-collector.sh",
    "sudo chown root:wazuh /var/ossec/wodles/metrics-collector.sh && sudo chmod 750 /var/ossec/wodles/metrics-collector.sh",
    "sudo /var/ossec/wodles/metrics-collector.sh   # Verify SOC_METRICS JSON output",
    "# Then assign the 'PACE Metrics Wodle' template in Groups & Config (or add it to /var/ossec/etc/ossec.conf) and restart wazuh-agent.",
  ].join("\n");
}
