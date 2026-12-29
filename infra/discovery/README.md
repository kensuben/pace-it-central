# PACE IT Central — LAN Discovery Collector

Standalone zero-dependency collector (Node.js 22+) that polls PACE IT Central for queued `DiscoveryRun` jobs, probes strictly inside allowlisted IPv4 CIDRs (`/22` or smaller), uploads SHA-256 checksummed batches, and finalizes runs with honest per-source status (`COMPLETE` / `PARTIAL` / `UNAVAILABLE`).

## 1. Enable Discovery on PACE IT Central

Generate a 32+ character bearer token and its SHA-256 hash:

```bash
TOKEN=$(openssl rand -hex 24)
HASH=$(printf '%s' "$TOKEN" | sha256sum | awk '{print $1}')
echo "Token: $TOKEN"
echo "Hash:  $HASH"
```

Add to `/opt/pace-it-central/deploy/.env`:

```env
DISCOVERY_ENABLED=true
DISCOVERY_PRINCIPALS_JSON=[{"id":"collector-main","tokenSha256":"<HASH>","role":"COLLECTOR","campusIds":["<CAMPUS_ID>"],"collectorId":"col-main"}]
```

## 2. Run Collector (Linux)

One-shot test:

```bash
PACE_API_URL=https://itcentral.pace.edu.vn \
PACE_DISCOVERY_TOKEN="$TOKEN" \
node infra/discovery/pace-lan-collector.mjs --once
```

For `MOCK` scopes (no network probing), append `--mock`.

## 3. Systemd Service Example

```ini
[Unit]
Description=PACE LAN Discovery Collector
After=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/pace-discovery.env
ExecStart=/usr/bin/node /opt/pace-it-central/infra/discovery/pace-lan-collector.mjs
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

Store `PACE_API_URL` and `PACE_DISCOVERY_TOKEN` in `/etc/pace-discovery.env` with `chmod 600`.
