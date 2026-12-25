#!/usr/bin/env bash
set -euo pipefail

# Enforce ownership and mode on PACE custom decoders/rules and API TLS certs
# copied from /wazuh-config-mount by Wazuh's 0-wazuh-init script.
if [[ -f /var/ossec/etc/decoders/soc_metrics_decoder.xml ]]; then
  chown wazuh:wazuh /var/ossec/etc/decoders/soc_metrics_decoder.xml
  chmod 660 /var/ossec/etc/decoders/soc_metrics_decoder.xml
fi

for rule_file in /var/ossec/etc/rules/soc_metrics_rules.xml /var/ossec/etc/rules/soc-custom-rules.xml; do
  if [[ -f "${rule_file}" ]]; then
    chown wazuh:wazuh "${rule_file}"
    chmod 660 "${rule_file}"
  fi
done

if [[ -f /var/ossec/api/configuration/ssl/server.crt ]]; then
  chown wazuh:wazuh /var/ossec/api/configuration/ssl/server.crt
  chmod 640 /var/ossec/api/configuration/ssl/server.crt
fi

if [[ -f /var/ossec/api/configuration/ssl/server.key ]]; then
  chown wazuh:wazuh /var/ossec/api/configuration/ssl/server.key
  chmod 600 /var/ossec/api/configuration/ssl/server.key
fi
