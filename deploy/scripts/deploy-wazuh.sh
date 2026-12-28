#!/usr/bin/env bash
set -euo pipefail

rotate_passwords=false
apply_retention=false
deploy_dir=""

for arg in "$@"; do
  case "${arg}" in
    --rotate-passwords) rotate_passwords=true ;;
    --apply-retention) apply_retention=true ;;
    -h|--help)
      echo "Usage: bash deploy/scripts/deploy-wazuh.sh [DEPLOY_DIR] [--rotate-passwords] [--apply-retention]"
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
config_dir="${deploy_dir}/wazuh/config"
app_certs_dir="${deploy_dir}/certs"
network_name="pace-digitaltwin_backend"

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

validate_wazuh_password() {
  local label="$1"
  local pw="$2"
  if [[ -z "${pw}" ]]; then
    echo "Missing ${label} in ${env_file}." >&2
    exit 1
  fi
  if (( ${#pw} < 8 || ${#pw} > 64 )) \
    || [[ ! "${pw}" =~ [A-Z] ]] \
    || [[ ! "${pw}" =~ [a-z] ]] \
    || [[ ! "${pw}" =~ [0-9] ]] \
    || [[ ! "${pw}" =~ [^A-Za-z0-9] ]]; then
    echo "${label} must be 8-64 characters and include uppercase, lowercase, a digit, and a symbol (e.g. 'PaceSoc@2026!#')." >&2
    exit 1
  fi
}

wazuh_indexer_image="$(read_env_var WAZUH_INDEXER_IMAGE)"
wazuh_indexer_image="${wazuh_indexer_image:-wazuh/wazuh-indexer:4.12.0}"
wazuh_certs_image="$(read_env_var WAZUH_CERTS_IMAGE)"
wazuh_certs_image="${wazuh_certs_image:-wazuh/wazuh-certs-generator:0.0.2}"
wazuh_api_password="$(read_env_var WAZUH_API_PASSWORD)"
wazuh_indexer_password="$(read_env_var WAZUH_INDEXER_PASSWORD)"
node_extra_ca_certs="$(read_env_var NODE_EXTRA_CA_CERTS)"
wazuh_retention_days="$(read_env_var WAZUH_RETENTION_DAYS)"
wazuh_retention_days="${wazuh_retention_days:-30}"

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
    "description": "PACE IT Central alerts retention policy (${wazuh_retention_days} days)",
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
        "index_patterns": ["wazuh-alerts-*"],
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
    sh -c 'curl -sS --cacert /usr/share/wazuh-indexer/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "${WAZUH_INDEXER_USER}:${WAZUH_INDEXER_PASSWORD}" -w "\n%{http_code}" "https://wazuh.indexer:9200/_plugins/_ism/policies/'"${policy_id}"'"')"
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
    sh -c 'curl -sS --cacert /usr/share/wazuh-indexer/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "${WAZUH_INDEXER_USER}:${WAZUH_INDEXER_PASSWORD}" -X PUT -H "Content-Type: application/json" --data-binary @- -w "\n%{http_code}" "'"${url}"'"')"
  put_status="$(printf '%s\n' "${put_res}" | tail -n 1)"
  put_body="$(printf '%s\n' "${put_res}" | sed '$d')"
  if [[ "${put_status}" != "200" && "${put_status}" != "201" ]]; then
    echo "Failed to apply ISM policy '${policy_id}' (HTTP ${put_status}): ${put_body}" >&2
    return 1
  fi

  # Attach to existing wazuh-alerts-* indices (non-fatal if none exist or already managed).
  docker compose --env-file "${env_file}" -f "${wazuh_compose}" exec -T wazuh.indexer \
    sh -c 'curl -sS --cacert /usr/share/wazuh-indexer/certs/root-ca.pem --resolve wazuh.indexer:9200:127.0.0.1 -u "${WAZUH_INDEXER_USER}:${WAZUH_INDEXER_PASSWORD}" -X POST -H "Content-Type: application/json" -d "{\"policy_id\":\"'"${policy_id}"'\"}" "https://wazuh.indexer:9200/_plugins/_ism/add/wazuh-alerts-*"' >/dev/null || true
  echo "ISM retention policy '${policy_id}' (${wazuh_retention_days} days) applied."
}

if [[ "${apply_retention}" == "true" ]]; then
  apply_ism_retention_policy
  exit 0
fi

validate_wazuh_password "WAZUH_API_PASSWORD" "${wazuh_api_password}"
validate_wazuh_password "WAZUH_INDEXER_PASSWORD" "${wazuh_indexer_password}"

# 1. Host prerequisite: vm.max_map_count >= 262144 for OpenSearch / Wazuh Indexer.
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

# 2. RAM advisory check.
if [[ -r /proc/meminfo ]]; then
  total_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  if [[ -n "${total_kb}" ]] && (( total_kb < 4194304 )); then
    echo "Warning: host has less than 4 GB RAM ($(( total_kb / 1024 )) MB). Wazuh Indexer + Manager may OOM under load." >&2
  fi
fi

# 3. Ensure shared backend network exists (created by deploy.sh).
if ! docker network inspect "${network_name}" >/dev/null 2>&1; then
  echo "Docker network '${network_name}' not found. Run deploy/scripts/deploy.sh first." >&2
  exit 1
fi

mkdir -p "${certs_dir}" "${config_dir}" "${app_certs_dir}"

# 4. Generate TLS certificates once if not already present.
# Generate inside the container's own filesystem and stream out via tar so this
# works under standard Docker, userns-remap, rootless Docker, Snap, and LXC.
if [[ ! -f "${certs_dir}/root-ca.pem" || ! -f "${certs_dir}/wazuh.manager.pem" || ! -f "${certs_dir}/wazuh.indexer.pem" ]]; then
  echo "Generating Wazuh TLS certificates..."
  docker run --rm --user 0:0 --entrypoint bash \
    -v "${config_dir}/certs.yml:/config/certs.yml:ro" \
    "${wazuh_certs_image}" -c \
    'set -euo pipefail; mkdir -p /certificates; /entrypoint.sh >&2; chmod 755 /certificates; chmod 644 /certificates/*; tar -C /certificates -cf - .' \
    | tar --no-same-owner -xf - -C "${certs_dir}"
  chmod 755 "${certs_dir}"
  if [[ -f "${certs_dir}/.gitignore" ]]; then
    chmod 644 "${certs_dir}/.gitignore"
  fi
  for required_cert in \
    root-ca.pem \
    root-ca-manager.pem \
    wazuh.indexer.pem \
    wazuh.indexer-key.pem \
    wazuh.manager.pem \
    wazuh.manager-key.pem \
    admin.pem \
    admin-key.pem; do
    if [[ ! -f "${certs_dir}/${required_cert}" ]]; then
      echo "Missing expected generated certificate: ${certs_dir}/${required_cert}" >&2
      exit 1
    fi
  done
  # CA private keys are never mounted into containers.
  for ca_key in "${certs_dir}/root-ca.key" "${certs_dir}/root-ca-manager.key"; do
    if [[ -f "${ca_key}" ]]; then
      chmod 600 "${ca_key}"
    fi
  done
  # Keep bind-mounted certs/keys readable across standard and userns-remapped UIDs.
  # wazuh.manager's 10-pace-perms.sh locks the copied server.key inside its volume to 600.
  chmod 644 \
    "${certs_dir}/root-ca.pem" \
    "${certs_dir}/root-ca-manager.pem" \
    "${certs_dir}/wazuh.indexer.pem" \
    "${certs_dir}/wazuh.indexer-key.pem" \
    "${certs_dir}/wazuh.manager.pem" \
    "${certs_dir}/wazuh.manager-key.pem" \
    "${certs_dir}/admin.pem" \
    "${certs_dir}/admin-key.pem"
fi

# 5. Export root CA for PACE IT Central (NODE_EXTRA_CA_CERTS=/certs/internal-ca.pem).
install -m 644 "${certs_dir}/root-ca.pem" "${app_certs_dir}/internal-ca.pem"

# 6. Generate internal_users.yml with real bcrypt hashes (never leaves demo passwords).
internal_users_file="${config_dir}/internal_users.yml"
if [[ ! -f "${internal_users_file}" || "${rotate_passwords}" == "true" ]]; then
  echo "Generating bcrypt password hashes for Wazuh Indexer..."
  docker pull "${wazuh_indexer_image}" >/dev/null
  hash_password() {
    local pw="$1"
    local output hash
    output="$(docker run --rm --entrypoint bash \
      -e "PW=${pw}" \
      -e "JAVA_HOME=/usr/share/wazuh-indexer/jdk" \
      -e "OPENSEARCH_JAVA_HOME=/usr/share/wazuh-indexer/jdk" \
      -e "OPENSEARCH_JAVA_OPTS=-Xms256m -Xmx256m" \
      "${wazuh_indexer_image}" -c \
      'export PATH="/usr/share/wazuh-indexer/jdk/bin:${PATH}"; /usr/share/wazuh-indexer/plugins/opensearch-security/tools/hash.sh -p "$PW"' 2>&1 || true)"
    hash="$(printf '%s\n' "${output}" | tr -d '\r' | grep -E '^[$]2[aby][$]' | tail -n 1 || true)"
    if [[ -z "${hash}" ]]; then
      echo "hash.sh output:" >&2
      printf '%s\n' "${output}" >&2
    fi
    printf '%s' "${hash}"
  }
  admin_hash="$(hash_password "${wazuh_indexer_password}")"
  kibana_pw="$(openssl rand -base64 24 | tr -d '\r\n')Aa1!"
  kibana_hash="$(hash_password "${kibana_pw}")"

  if [[ "${admin_hash}" != \$2* || "${kibana_hash}" != \$2* ]]; then
    echo "Failed to generate valid bcrypt hashes from ${wazuh_indexer_image}." >&2
    exit 1
  fi

  cat > "${internal_users_file}" <<EOF
---
_meta:
  type: "internalusers"
  config_version: 2

admin:
  hash: "${admin_hash}"
  reserved: true
  backend_roles:
  - "admin"
  description: "PACE Wazuh Indexer admin user"

kibanaserver:
  hash: "${kibana_hash}"
  reserved: true
  description: "Internal service account (unused when Dashboard is not deployed)"
EOF
  chmod 644 "${internal_users_file}"
fi

# 7. Pull and start Wazuh stack, waiting until both Indexer and Manager report healthy.
docker compose --env-file "${env_file}" -f "${wazuh_compose}" pull
docker compose --env-file "${env_file}" -f "${wazuh_compose}" up -d --wait --wait-timeout 240

# 7b. Apply ISM retention policy for wazuh-alerts-* indices.
apply_ism_retention_policy

# 8. Validate bundled custom decoder & rules inside wazuh.manager.
echo "Validating Wazuh custom rules with wazuh-analysisd -t..."
docker compose --env-file "${env_file}" -f "${wazuh_compose}" exec -T wazuh.manager /var/ossec/bin/wazuh-analysisd -t

# 9. Recreate app & soc-triage-worker so they pick up /certs/internal-ca.pem and .env Wazuh settings.
if [[ -f "${app_compose}" ]] && docker compose --env-file "${env_file}" -f "${app_compose}" ps --status running --services | grep -qx "app"; then
  if [[ -z "${node_extra_ca_certs}" ]]; then
    echo "Note: set NODE_EXTRA_CA_CERTS=/certs/internal-ca.pem in ${env_file} for strict TLS verification." >&2
  fi
  docker compose --env-file "${env_file}" -f "${app_compose}" up -d --no-build --force-recreate app soc-triage-worker
fi

docker compose --env-file "${env_file}" -f "${wazuh_compose}" ps
echo "Wazuh Manager (https://wazuh.manager:55000) and Indexer (https://wazuh.indexer:9200) are ready."
