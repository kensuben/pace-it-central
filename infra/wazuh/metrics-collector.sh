#!/usr/bin/env bash
# Prints one marked JSON line (SOC_METRICS {...}) of CPU, memory and disk usage (max % across / and /var/lib/docker or PACE_METRICS_DISK_PATHS).
# If any value cannot be measured it prints nothing and exits non-zero: no made-up numbers.
set -euo pipefail
export LC_ALL=C

PROC_ROOT="${PROC_ROOT:-/proc}"
ENV_FILE="${PACE_METRICS_ENV:-/etc/pace-metrics.env}"

read_env_key() {
  local key="$1" line value
  [ -r "$ENV_FILE" ] || return 0
  line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
  value="${line#*=}"
  value="${value%$'\r'}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

# Prints "<total> <idle>" jiffies. Guest time is already included in user/nice.
cpu_sample() {
  awk '/^cpu / { total = 0; for (i = 2; i <= 9 && i <= NF; i++) total += $i; printf "%.0f %.0f\n", total, $5 + $6; exit }' "$PROC_ROOT/stat"
}

read -r total1 idle1 <<<"$(cpu_sample)"
sleep 0.5
read -r total2 idle2 <<<"$(cpu_sample)"
cpu=$(awk -v t="$((total2 - total1))" -v i="$((idle2 - idle1))" \
  'BEGIN { if (t <= 0) exit 1; v = 100 * (t - i) / t; if (v < 0) v = 0; if (v > 100) v = 100; printf "%.1f", v }')

memory=$(awk '/^MemTotal:/ { total = $2 } /^MemAvailable:/ { available = $2; seen = 1 }
  END { if (total <= 0 || !seen) exit 1; printf "%.1f", 100 * (total - available) / total }' "$PROC_ROOT/meminfo")

# Measure max % used across configured mount paths (defaults to / and /var/lib/docker if present).
DISK_PATHS_RAW="${PACE_METRICS_DISK_PATHS:-$(read_env_key PACE_METRICS_DISK_PATHS)}"
disk_paths=()
if [ -n "$DISK_PATHS_RAW" ]; then
  IFS=', ' read -r -a disk_paths <<<"$DISK_PATHS_RAW"
else
  disk_paths=(/)
  [ -d /var/lib/docker ] && disk_paths+=(/var/lib/docker)
fi

storage=""
for mount_path in "${disk_paths[@]}"; do
  [ -n "$mount_path" ] && [ -e "$mount_path" ] || continue
  # Count from the right: filesystem names may contain spaces.
  pct=$(df -P "$mount_path" 2>/dev/null | awk 'NR == 2 { v = $(NF - 1); sub(/%$/, "", v); print v }' || true)
  if [[ $pct =~ ^([0-9]{1,2}(\.[0-9]+)?|100(\.0+)?)$ ]]; then
    if [ -z "$storage" ] || awk -v a="$pct" -v b="$storage" 'BEGIN { exit !(a + 0 > b + 0) }'; then
      storage="$pct"
    fi
  fi
done

for value in "$cpu" "$memory" "$storage"; do
  if ! [[ $value =~ ^([0-9]{1,2}(\.[0-9]+)?|100(\.0+)?)$ ]]; then
    echo "metrics-collector: could not read a numeric value" >&2
    exit 1
  fi
done

# JSON escaping: drop control characters, then escape backslashes and quotes.
host=$(hostname | tr -d '\000-\037\177')
host=${host//\\/\\\\}
host=${host//\"/\\\"}

printf 'SOC_METRICS {"soc_metrics":{"hostname":"%s","cpu":%s,"memory":%s,"storage":%s,"timestamp":"%s"}}\n' \
  "$host" "$cpu" "$memory" "$storage" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Optional direct HTTPS push to PACE IT Central (/api/soc/metrics/ingest)
# Works cleanly on both Wazuh 5.0 and 4.x without custom Engine decoders.
PACE_METRICS_URL="${PACE_METRICS_URL:-$(read_env_key PACE_METRICS_URL)}"
PACE_METRICS_TOKEN="${PACE_METRICS_TOKEN:-$(read_env_key PACE_METRICS_TOKEN)}"
CLIENT_KEYS="${WAZUH_CLIENT_KEYS:-/var/ossec/etc/client.keys}"
STRICT="${PACE_METRICS_STRICT:-0}"

agent_id=""
agent_name=""
if [ -r "$CLIENT_KEYS" ]; then
  read -r agent_id agent_name _ < <(awk 'NF >= 2 { print $1, $2; exit }' "$CLIENT_KEYS" || true) || true
fi
agent_id="$(printf '%s' "${agent_id:-}" | tr -cd '0-9')"
agent_name="$(printf '%s' "${agent_name:-}" | tr -d '\000-\037\177')"
agent_name="${agent_name//\\/\\\\}"
agent_name="${agent_name//\"/\\\"}"

if [ -z "$PACE_METRICS_URL" ]; then
  if [ "$STRICT" = "1" ]; then
    echo "metrics-collector: PACE_METRICS_URL is missing or unreadable" >&2
    exit 1
  fi
  exit 0
fi
if [ -z "$PACE_METRICS_TOKEN" ]; then
  if [ "$STRICT" = "1" ]; then
    echo "metrics-collector: PACE_METRICS_TOKEN is missing or unreadable" >&2
    exit 1
  fi
  exit 0
fi
if [ -z "$agent_id" ]; then
  if [ "$STRICT" = "1" ]; then
    echo "metrics-collector: agent ID is missing or client.keys is empty" >&2
    exit 1
  fi
  exit 0
fi
if ! command -v curl >/dev/null 2>&1; then
  if [ "$STRICT" = "1" ]; then
    echo "metrics-collector: curl is not installed" >&2
    exit 1
  fi
  exit 0
fi

ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
payload="$(printf '{"agentId":"%s","agentName":"%s","hostname":"%s","cpu":%s,"memory":%s,"storage":%s,"timestamp":"%s"}' \
  "$agent_id" "$agent_name" "$host" "$cpu" "$memory" "$storage" "$ts")"
curl_tls_args=()
case "$PACE_METRICS_URL" in
  https://*) curl_tls_args=(--proto '=https' --proto-redir '=https' --tlsv1.2) ;;
esac

if [ "$STRICT" = "1" ]; then
  code="$(printf 'header = "Authorization: Bearer %s"\n' "$PACE_METRICS_TOKEN" |
    curl -K - -sS ${curl_tls_args[@]+"${curl_tls_args[@]}"} -m 10 -o /dev/null -w '%{http_code}' -X POST \
      -H "Content-Type: application/json" --data-binary "$payload" "$PACE_METRICS_URL")" || code="000"
  case "$code" in
    2[0-9][0-9]) ;;
    *)
      echo "metrics-collector: push failed (HTTP ${code})" >&2
      exit 1
      ;;
  esac
else
  printf 'header = "Authorization: Bearer %s"\n' "$PACE_METRICS_TOKEN" |
    curl -K - -fsS ${curl_tls_args[@]+"${curl_tls_args[@]}"} -m 5 -X POST \
      -H "Content-Type: application/json" --data-binary "$payload" \
      "$PACE_METRICS_URL" >/dev/null 2>&1 || true
fi
