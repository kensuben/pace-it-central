#!/usr/bin/env bash
# Prints one marked JSON line (SOC_METRICS {...}) of CPU, memory and root-disk usage for the Wazuh command wodle.
# If any value cannot be measured it prints nothing and exits non-zero: no made-up numbers.
set -euo pipefail
export LC_ALL=C

PROC_ROOT="${PROC_ROOT:-/proc}"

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

# Count from the right: filesystem names may contain spaces.
storage=$(df -P / | awk 'NR == 2 { v = $(NF - 1); sub(/%$/, "", v); print v }')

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
