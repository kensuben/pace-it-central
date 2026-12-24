// Pure builders for agent install commands. Inputs are validated because operators paste the result into a root shell.

const HOST_PATTERN = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^[0-9A-Fa-f]*:[0-9A-Fa-f:.]+$/;
const VERSION_PATTERN = /^\d{1,2}\.\d{1,2}\.\d{1,2}$/;

export const isValidManagerHost = (value: string) => HOST_PATTERN.test(value);
export const isValidAgentVersion = (value: string) => VERSION_PATTERN.test(value);

/** Null until the host is valid. Without a version the latest 4.x package is installed. */
export function linuxInstallCommand(host: string, version: string): string | null {
  if (!isValidManagerHost(host) || (version && !isValidAgentVersion(version))) return null;
  const pkg = version ? `wazuh-agent=${version}-1` : "wazuh-agent";
  return [
    "curl -s https://packages.wazuh.com/key/GPG-KEY-WAZUH | sudo gpg --no-default-keyring --keyring gnupg-ring:/usr/share/keyrings/wazuh.gpg --import",
    "sudo chmod 644 /usr/share/keyrings/wazuh.gpg",
    'echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/4.x/apt/ stable main" | sudo tee /etc/apt/sources.list.d/wazuh.list',
    "sudo apt-get update",
    `sudo WAZUH_MANAGER='${host}' apt-get install -y ${pkg}`,
    "sudo systemctl daemon-reload",
    "sudo systemctl enable --now wazuh-agent",
  ].join("\n");
}

/** The MSI download URL names an exact release, so a version is required. */
export function windowsInstallCommand(host: string, version: string): string | null {
  if (!isValidManagerHost(host) || !isValidAgentVersion(version)) return null;
  return [
    `Invoke-WebRequest -Uri https://packages.wazuh.com/4.x/windows/wazuh-agent-${version}-1.msi -OutFile $env:TEMP\\wazuh-agent.msi`,
    `Start-Process msiexec.exe -Wait -ArgumentList "/i $env:TEMP\\wazuh-agent.msi /q WAZUH_MANAGER=${host}"`,
    "NET START WazuhSvc",
  ].join("\n");
}
