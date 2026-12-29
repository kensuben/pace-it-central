#!/usr/bin/env bash
set -euo pipefail

apply_retention=false
force_credentials=false
reset_v4=false
deploy_dir=""

for arg in "$@"; do
  case "${arg}" in
    --apply-retention) apply_retention=true ;;
    --force-credentials) force_credentials=true ;;
    --reset-v4) reset_v4=true ;;
    -h|--help)
      echo "Usage: bash deploy/scripts/deploy-wazuh.sh [DEPLOY_DIR] [--reset-v4] [--force-credentials] [--apply-retention]"
      exit 0
      ;;
    *) deploy_dir="${arg}" ;;
  esac
done

deploy_dir="${deploy_dir:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
env_file="${deploy_dir}/.env"
app_compose="${deploy_dir}/compose.prod.yaml"
wazuh_compose="${deploy_dir}/compose.wazuh.yaml"
certs_dir="${deploy_dir}/wazuh/certs"
creds_dir="${deploy_dir}/wazuh/credentials"
app_certs_dir="${deploy_dir}/certs"
network_name="pace-digitaltwin_backend"
certs_tool_url="https://packages.wazuh.com/production/5.x/installation-assistant/wazuh-certs-tool-5.0.0.sh"

if [[ ! -f "${env_file}" ]]; then
  echo "Missing ${env_file}; copy env.example and provide production values." >&2
  exit 1
fi

if [[ ! -f "${wazuh_compose}" ]]; then
  echo "Missing ${wazuh_compose}; sync the deploy/ directory from the repository first." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose plugin v2 is required." >&2
  exit 1
fi

# Safely read a single key from .env without eval/source.
read_env_var() {
  local key="$1"
  local line value
  line="$(grep -E "^${key}=" "${env_file}" | tail -n 1 || true)"
  value="${line#*=}"
  value="${value%$'\r'}"
  if [[ "${value}" == \"*\" && "${value}" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "${value}" == \'*\' && "${value}" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "${value}"
}

# Official Wazuh 5.0 password policy:
# 12-64 characters from A-Z a-z 0-9 . , _ + : @ % ^ = ~ -
# with at least one lowercase, uppercase, digit, and allowed symbol.
validate_wazuh_v5_password() {
  local label="$1"
  local pw="$2"
  if [[ -z "${pw}" ]]; then
    echo "Missing ${label} in ${env_file}." >&2
    exit 1
  fi
  if [[ "${pw}" =~ [^ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,_+:@%^=~-] ]]; then
    echo "${label} contains characters disallowed by Wazuh 5.0 (e.g. '!' or '#')." >&2
    echo "Allowed characters: A-Z a-z 0-9 . , _ + : @ % ^ = ~ - (example: 'PaceSoc@2026._+')." >&2
    exit 1
  fi
  if (( ${#pw} < 12 || ${#pw} > 64 )) \
    || [[ ! "${pw}" =~ [a-z] ]] \
    || [[ ! "${pw}" =~ [A-Z] ]] \
    || [[ ! "${pw}" =~ [0-9] ]] \
    || [[ ! "${pw}" =~ [.,_+:@%^=~-] ]]; then
    echo "${label} must be 12-64 chars with uppercase, lowercase, digit, and a symbol from .,_+:@%^=~- (example: 'PaceSoc@2026._+')." >&2
    exit 1
  fi
}

generate_v5_password() {
  local pw=""
  until [[ ${#pw} -eq 32 ]] \
    && [[ "${pw}" =~ [a-z] ]] \
    && [[ "${pw}" =~ [A-Z] ]] \
    && [[ "${pw}" =~ [0-9] ]] \
    && [[ "${pw}" =~ [.,_+:@%^=~-] ]]; do
    pw="$(LC_ALL=C tr -dc 'A-Za-z0-9.,_+:@%^=~-' < /dev/urandom 2>/dev/null | head -c 32 || true)"
  done
  printf '%s' "${pw}"
}

wazuh_indexer_image="$(read_env_var WAZUH_INDEXER_IMAGE)"
wazuh_indexer_image="${wazuh_indexer_image:-wazuh/wazuh-indexer:5.0.0}"
wazuh_indexer_java_opts="$(read_env_var WAZUH_INDEXER_JAVA_OPTS)"
wazuh_api_user="$(read_env_var WAZUH_API_USER)"
wazuh_api_user="${wazuh_api_user:-wazuh}"
wazuh_api_password="$(read_env_var WAZUH_API_PASSWORD)"
wazuh_indexer_password="$(read_env_var WAZUH_INDEXER_PASSWORD)"
wazuh_manager_host="$(read_env_var WAZUH_MANAGER_HOST)"
wazuh_extra_sans="$(read_env_var WAZUH_MANAGER_EXTRA_SANS)"
node_extra_ca_certs="$(read_env_var NODE_EXTRA_CA_CERTS)"
wazuh_retention_days="$(read_env_var WAZUH_RETENTION_DAYS)"
wazuh_retention_days="${wazuh_retention_days:-30}"

if [[ "${wazuh_indexer_java_opts}" =~ -(Xms|Xmx)1g\b ]]; then
  echo "Warning: WAZUH_INDEXER_JAVA_OPTS='${wazuh_indexer_java_opts}' is too low for Wazuh 5.0.0 and can cause 429 circuit_breaking_exception. Recommend '-Xms3g -Xmx3g'." >&2
fi

if [[ ! "${wazuh_retention_days}" =~ ^[1-9][0-9]*$ ]]; then
  echo "WAZUH_RETENTION_DAYS must be a positive integer (got '${wazuh_retention_days}')." >&2
  exit 1
fi

apply_ism_retention_policy() {
  local policy_id="pace-alerts-retention"
  local policy_json
  policy_json="$(cat <<EOF
{
  "policy": {
    "description": "PACE IT Central Wazuh 5.0 events/findings retention policy (${wazuh_retention_days} days)",
    "default_state": "hot",
    "states": [
      {
        "name": "hot",
        "actions": [],
        "transitions": [
          {
            "state_name": "delete",
            "conditions": {
              "min_index_age": "${wazuh_retention_days}d"
            }
          }
        ]
      },
      {
        "name": "delete",
        "actions": [
          {
            "delete": {}
          }
        ],
        "transitions": []
      }
    ],
    "ism_template": [
      {
        "index_patterns": ["wazuh-events-v5-*", "wazuh-findings-v5-*", "wazuh-alerts-*"],
        "priority": 100
      }
    ]
  }
}
EOF
)"
  echo "Applying Wazuh Indexer ISM retention policy '${policy_id}' (${wazuh_retention_days}d)..."
  local existing status body seq_no primary_term url
  existing="$(docker compose --env-file "${env_file}" -f "${wazuh_compose}" exec -T wazuh.indexer \
    sh -c 'PW="$(grep "^WAZUH_INDEXER_ADMIN_PASSWORD=" /run/secrets/wazuh-credentials | cut -d= -f2-)"; curl -sS --cacert /usr/share/wazuh-indexer/config/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "admin:${PW}" -w "\n%{http_code}" "https://wazuh.indexer:9200/_plugins/_ism/policies/'"${policy_id}"'"')"
  status="$(printf '%s\n' "${existing}" | tail -n 1)"
  body="$(printf '%s\n' "${existing}" | sed '$d')"

  if [[ "${status}" == "404" ]]; then
    url="https://wazuh.indexer:9200/_plugins/_ism/policies/${policy_id}"
  elif [[ "${status}" == "200" ]]; then
    seq_no="$(printf '%s' "${body}" | grep -oE '"_seq_no":[0-9]+' | head -n 1 | cut -d: -f2 || true)"
    primary_term="$(printf '%s' "${body}" | grep -oE '"_primary_term":[0-9]+' | head -n 1 | cut -d: -f2 || true)"
    if [[ -z "${seq_no}" || -z "${primary_term}" ]]; then
      echo "Could not read _seq_no/_primary_term from existing ISM policy response." >&2
      return 1
    fi
    url="https://wazuh.indexer:9200/_plugins/_ism/policies/${policy_id}?if_seq_no=${seq_no}&if_primary_term=${primary_term}"
  else
    echo "Unexpected HTTP ${status} reading ISM policy '${policy_id}': ${body}" >&2
    return 1
  fi

  local put_res put_status put_body
  put_res="$(printf '%s' "${policy_json}" | docker compose --env-file "${env_file}" -f "${wazuh_compose}" exec -T wazuh.indexer \
    sh -c 'PW="$(grep "^WAZUH_INDEXER_ADMIN_PASSWORD=" /run/secrets/wazuh-credentials | cut -d= -f2-)"; curl -sS --cacert /usr/share/wazuh-indexer/config/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "admin:${PW}" -X PUT -H "Content-Type: application/json" --data-binary @- -w "\n%{http_code}" "'"${url}"'"')"
  put_status="$(printf '%s\n' "${put_res}" | tail -n 1)"
  put_body="$(printf '%s\n' "${put_res}" | sed '$d')"
  if [[ "${put_status}" != "200" && "${put_status}" != "201" ]]; then
    echo "Failed to apply ISM policy '${policy_id}' (HTTP ${put_status}): ${put_body}" >&2
    return 1
  fi

  # Attach to existing Wazuh 5.0 and legacy 4.x alert/event indices (non-fatal if absent or already managed).
  for pattern in "wazuh-events-v5-*" "wazuh-findings-v5-*" "wazuh-alerts-*"; do
    docker compose --env-file "${env_file}" -f "${wazuh_compose}" exec -T wazuh.indexer \
      sh -c 'PW="$(grep "^WAZUH_INDEXER_ADMIN_PASSWORD=" /run/secrets/wazuh-credentials | cut -d= -f2-)"; curl -sS --cacert /usr/share/wazuh-indexer/config/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "admin:${PW}" -X POST -H "Content-Type: application/json" -d "{\"policy_id\":\"'"${policy_id}"'\"}" "https://wazuh.indexer:9200/_plugins/_ism/add/'"${pattern}"'"' >/dev/null || true
  done
  echo "ISM retention policy '${policy_id}' (${wazuh_retention_days} days) applied."
}

if [[ "${apply_retention}" == "true" ]]; then
  apply_ism_retention_policy
  exit 0
fi

validate_wazuh_v5_password "WAZUH_API_PASSWORD" "${wazuh_api_password}"
validate_wazuh_v5_password "WAZUH_INDEXER_PASSWORD" "${wazuh_indexer_password}"

if [[ "${wazuh_api_user}" == "wazuh-wui" ]]; then
  echo "Warning: WAZUH_API_USER is 'wazuh-wui'. In Wazuh 5.0, set WAZUH_API_USER=wazuh in ${env_file} for superuser API access and enrollment token minting." >&2
fi

# 1. Host prerequisite: vm.max_map_count >= 262144 for OpenSearch 3 / Wazuh Indexer 5.0.
current_map_count="$(sysctl -n vm.max_map_count 2>/dev/null || echo 0)"
if (( current_map_count < 262144 )); then
  if [[ "${EUID}" -eq 0 ]]; then
    echo "Setting vm.max_map_count=262144..."
    sysctl -w vm.max_map_count=262144 >/dev/null
    echo "vm.max_map_count=262144" > /etc/sysctl.d/99-wazuh.conf
  else
    echo "vm.max_map_count is ${current_map_count} (< 262144). Run:" >&2
    echo "  sudo sysctl -w vm.max_map_count=262144 && echo 'vm.max_map_count=262144' | sudo tee /etc/sysctl.d/99-wazuh.conf" >&2
    exit 1
  fi
fi

# 2. RAM advisory check (Wazuh 5.0 recommends >= 8 GB total RAM).
if [[ -r /proc/meminfo ]]; then
  total_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  if [[ -n "${total_kb}" ]] && (( total_kb < 6291456 )); then
    echo "Warning: host has less than 6 GB RAM ($(( total_kb / 1024 )) MB). Wazuh 5.0 Indexer + Manager recommend 8 GB RAM." >&2
  fi
fi

# 3. Ensure shared backend network exists (created by deploy.sh).
if ! docker network inspect "${network_name}" >/dev/null 2>&1; then
  echo "Docker network '${network_name}' not found. Run deploy/scripts/deploy.sh first." >&2
  exit 1
fi

# 4. Optional clean cutover from Wazuh 4.x stack.
if [[ "${reset_v4}" == "true" ]]; then
  echo "Stopping existing pace-wazuh containers before clean 5.0.0 initialization..."
  docker compose --env-file "${env_file}" -f "${wazuh_compose}" down --remove-orphans || true
  if [[ -d "${certs_dir}" && ! -f "${certs_dir}/wazuh.manager-remoted.pem" ]]; then
    backup_dir="${deploy_dir}/wazuh/certs-v4-backup-$(date +%Y%m%d%H%M%S)"
    echo "Backing up legacy 4.x certs to ${backup_dir}..."
    mv "${certs_dir}" "${backup_dir}"
  fi
fi

mkdir -p "${certs_dir}" "${creds_dir}" "${app_certs_dir}"

# 5. Generate Wazuh 5.0 TLS certificates (including remoted & apid pairs with agent SANs).
if [[ ! -f "${certs_dir}/root-ca.pem" \
  || ! -f "${certs_dir}/wazuh.indexer.pem" \
  || ! -f "${certs_dir}/wazuh.manager-remoted.pem" \
  || ! -f "${certs_dir}/wazuh.manager-apid.pem" ]]; then
  echo "Generating Wazuh 5.0.0 TLS certificates..."
  work_dir="$(mktemp -d)"
  trap 'rm -rf -- "${work_dir}"' EXIT

  curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 \
    "${certs_tool_url}" -o "${work_dir}/wazuh-certs-tool.sh"
  chmod 700 "${work_dir}/wazuh-certs-tool.sh"

  declare -a extra_hosts=()
  if [[ -n "${wazuh_manager_host}" ]]; then
    extra_hosts+=("${wazuh_manager_host}")
  fi
  if [[ -n "${wazuh_extra_sans}" ]]; then
    IFS=',' read -r -a san_parts <<< "${wazuh_extra_sans}"
    for item in "${san_parts[@]}"; do
      item="$(printf '%s' "${item}" | tr -d '[:space:]')"
      [[ -n "${item}" ]] && extra_hosts+=("${item}")
    done
  fi

  declare -a ip_sans=()
  declare -a dns_sans=("wazuh.manager")
  declare -a agent_san_args=()
  for entry in "${extra_hosts[@]}"; do
    if [[ "${entry}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      ip_sans+=("${entry}")
    elif [[ "${entry}" != "wazuh.manager" ]]; then
      dns_sans+=("${entry}")
    fi
    agent_san_args+=(--agent-san "${entry}")
  done

  {
    echo "nodes:"
    echo "  indexer:"
    echo "    - name: wazuh.indexer"
    echo '      dns: "wazuh.indexer"'
    echo "  manager:"
    echo "    - name: wazuh.manager"
    if (( ${#ip_sans[@]} > 0 )); then
      echo "      ip:"
      for ip in "${ip_sans[@]}"; do
        echo "        - \"${ip}\""
      done
    fi
    echo "      dns:"
    for dns in "${dns_sans[@]}"; do
      echo "        - \"${dns}\""
    done
  } > "${work_dir}/config.yml"

  (
    cd "${work_dir}"
    bash ./wazuh-certs-tool.sh -A "${agent_san_args[@]}" --api-san wazuh.manager --api-san 127.0.0.1
  )

  for required_cert in \
    root-ca.pem \
    wazuh.indexer.pem \
    wazuh.indexer-key.pem \
    admin.pem \
    admin-key.pem \
    wazuh.manager-remoted.pem \
    wazuh.manager-remoted-key.pem \
    wazuh.manager-apid.pem \
    wazuh.manager-apid-key.pem; do
    if [[ ! -f "${work_dir}/wazuh-certificates/${required_cert}" ]]; then
      echo "Missing expected generated v5 certificate: ${required_cert}" >&2
      exit 1
    fi
    cp "${work_dir}/wazuh-certificates/${required_cert}" "${certs_dir}/${required_cert}"
  done

  if [[ -f "${work_dir}/wazuh-certificates/root-ca.key" ]]; then
    cp "${work_dir}/wazuh-certificates/root-ca.key" "${certs_dir}/root-ca.key"
    chmod 600 "${certs_dir}/root-ca.key"
  fi
fi

# 6. Export root CA for PACE IT Central (NODE_EXTRA_CA_CERTS=/certs/internal-ca.pem).
install -m 644 "${certs_dir}/root-ca.pem" "${app_certs_dir}/internal-ca.pem"

# 7. Create Wazuh 5.0 Docker secret credential files once (never overwritten unless --force-credentials).
indexer_creds_file="${creds_dir}/indexer.env"
manager_creds_file="${creds_dir}/manager.env"
if [[ ! -f "${indexer_creds_file}" || ! -f "${manager_creds_file}" || "${force_credentials}" == "true" ]]; then
  echo "Writing Wazuh 5.0.0 credential secret files..."
  umask 077
  chmod 700 "${creds_dir}"
  kibana_pw="$(generate_v5_password)"
  manager_indexer_pw="$(generate_v5_password)"
  wui_pw="$(generate_v5_password)"

  cat > "${indexer_creds_file}" <<EOF
WAZUH_INDEXER_ADMIN_PASSWORD=${wazuh_indexer_password}
WAZUH_INDEXER_KIBANASERVER_PASSWORD=${kibana_pw}
WAZUH_INDEXER_MANAGER_PASSWORD=${manager_indexer_pw}
EOF

  cat > "${manager_creds_file}" <<EOF
WAZUH_INDEXER_MANAGER_PASSWORD=${manager_indexer_pw}
WAZUH_MANAGER_API_PASSWORD=${wazuh_api_password}
WAZUH_MANAGER_WUI_PASSWORD=${wui_pw}
EOF

  chmod 600 "${indexer_creds_file}" "${manager_creds_file}"
fi

# 8. Pull Wazuh 5.0.0 images first so UID/GID mapping can be detected safely.
docker compose --env-file "${env_file}" -f "${wazuh_compose}" pull

map_container_id() {
  local map_file="$1" target="$2"
  docker run --rm --entrypoint sh "${wazuh_indexer_image}" -c \
    "awk -v t=${target} 't >= \$1 && t < (\$1 + \$3) { print \$2 + (t - \$1); exit }' ${map_file}" 2>/dev/null | tr -d '\r\n' || true
}

host_root_uid="$(map_container_id /proc/self/uid_map 0)"
host_root_gid="$(map_container_id /proc/self/gid_map 0)"
host_wazuh_gid="$(map_container_id /proc/self/gid_map 101)"
[[ "${host_root_uid}" =~ ^[0-9]+$ ]] || host_root_uid=0
[[ "${host_root_gid}" =~ ^[0-9]+$ ]] || host_root_gid=0
[[ "${host_wazuh_gid}" =~ ^[0-9]+$ ]] || host_wazuh_gid=101
echo "Docker UID/GID mapping: container 0:0 -> host ${host_root_uid}:${host_root_gid}, container gid 101 -> host ${host_wazuh_gid}"

# Apply Wazuh 5.0 ownership & permissions on every run so re-runs repair userns-remapped hosts too.
if [[ "${EUID}" -eq 0 ]]; then
  chown "${host_root_uid}:${host_wazuh_gid}" \
    "${certs_dir}/root-ca.pem" \
    "${certs_dir}/wazuh.indexer.pem" \
    "${certs_dir}/wazuh.indexer-key.pem" \
    "${certs_dir}/wazuh.manager-remoted.pem" \
    "${certs_dir}/wazuh.manager-remoted-key.pem" \
    "${certs_dir}/wazuh.manager-apid.pem" \
    "${certs_dir}/wazuh.manager-apid-key.pem"
  chown "${host_root_uid}:${host_root_gid}" "${certs_dir}/admin.pem" "${certs_dir}/admin-key.pem"
  chown "${host_root_uid}:${host_root_gid}" "${creds_dir}" "${indexer_creds_file}" "${manager_creds_file}"
fi
chmod 640 \
  "${certs_dir}/root-ca.pem" \
  "${certs_dir}/wazuh.indexer.pem" \
  "${certs_dir}/wazuh.indexer-key.pem" \
  "${certs_dir}/wazuh.manager-remoted.pem" \
  "${certs_dir}/wazuh.manager-remoted-key.pem" \
  "${certs_dir}/wazuh.manager-apid.pem" \
  "${certs_dir}/wazuh.manager-apid-key.pem"
chmod 600 "${certs_dir}/admin.pem" "${certs_dir}/admin-key.pem"
chmod 700 "${creds_dir}"
chmod 600 "${indexer_creds_file}" "${manager_creds_file}"

# 8b. Start Wazuh 5.0.0 stack, waiting until both Indexer and Manager report healthy.
docker compose --env-file "${env_file}" -f "${wazuh_compose}" up -d --wait --wait-timeout 300

# 9. Apply ISM retention policy for Wazuh 5.0 events/findings indices.
apply_ism_retention_policy

# 10. Recreate app & soc-triage-worker so they pick up /certs/internal-ca.pem and .env Wazuh settings.
if [[ -f "${app_compose}" ]] && docker compose --env-file "${env_file}" -f "${app_compose}" ps --status running --services | grep -qx "app"; then
  if [[ -z "${node_extra_ca_certs}" ]]; then
    echo "Note: set NODE_EXTRA_CA_CERTS=/certs/internal-ca.pem in ${env_file} for strict TLS verification." >&2
  fi
  docker compose --env-file "${env_file}" -f "${app_compose}" up -d --no-build --force-recreate app soc-triage-worker
fi

docker compose --env-file "${env_file}" -f "${wazuh_compose}" ps
echo "Wazuh 5.0.0 Manager (https://wazuh.manager:55000, agent port 1517/TCP) and Indexer (https://wazuh.indexer:9200) are ready."
echo "Import custom Sigma rules from deploy/wazuh/rules-v5/pace-sigma-rules.yml via Ruleset Management."
