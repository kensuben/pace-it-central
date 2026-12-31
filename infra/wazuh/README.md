# Wazuh configuration

Requires Wazuh 4.2 or later (PCRE2 rules).

## Manager

```bash
sudo install -o wazuh -g wazuh -m 660 soc_metrics_decoder.xml /var/ossec/etc/decoders/
sudo install -o wazuh -g wazuh -m 660 soc_metrics_rules.xml soc-custom-rules.xml /var/ossec/etc/rules/
sudo /var/ossec/bin/wazuh-analysisd -t   # must finish without errors
sudo systemctl restart wazuh-manager
```

When upgrading from the legacy `pace-soc` files, overwrite them under the same names.
Keeping both copies would define duplicate rule IDs. Replace the collector on every agent too:
the decoder ignores the legacy output, which lacks the `SOC_METRICS` marker.

Test a sample with `sudo /var/ossec/bin/wazuh-logtest`:

```text
SOC_METRICS {"soc_metrics":{"hostname":"web01","cpu":9.0,"memory":82.5,"storage":96,"timestamp":"2026-01-01T00:00:00Z"}}
```

The file integrity rules (100500-100502) need syscheck to monitor `/etc` (the agent default).

## Ubuntu agent

```bash
sudo install -o root -g wazuh -m 750 metrics-collector.sh /var/ossec/wodles/
sudo /var/ossec/wodles/metrics-collector.sh   # prints one SOC_METRICS line
```

Add inside `<ossec_config>` in `/var/ossec/etc/ossec.conf`, then `sudo systemctl restart wazuh-agent`:

```xml
<wodle name="command">
  <disabled>no</disabled>
  <tag>soc-metrics</tag>
  <command>/var/ossec/wodles/metrics-collector.sh</command>
  <interval>1m</interval>
  <ignore_output>no</ignore_output>
  <run_on_start>yes</run_on_start>
  <timeout>30</timeout>
</wodle>
```

## Patching hosts running an older metrics collector

Hosts already enrolled with an older `metrics-collector.sh` / `pace-metrics.service` only need **Step 2** re-run (no need to reinstall `wazuh-agent`). This updates the collector script to send the bearer token via `curl -K -` stdin and enables `PACE_METRICS_STRICT=1` on the systemd service.

Note: after patching, any temporary network outage or non-`2xx` response from PACE IT Central will mark `pace-metrics.service` as `failed` until the next successful 60-second run.
