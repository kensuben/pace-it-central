#!/usr/bin/env bash
set -euo pipefail
umask 077

install_cron=false
declare -a positional=()

for arg in "$@"; do
  case "${arg}" in
    --install-cron) install_cron=true ;;
    -h|--help)
      echo "Usage: bash deploy/scripts/backup.sh [DEPLOY_DIR] [BACKUP_DIR] [--install-cron]"
      exit 0
      ;;
    *) positional+=("${arg}") ;;
  esac
done

script_path="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
deploy_dir="${positional[0]:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
backup_dir="${positional[1]:-${deploy_dir}/backups}"
env_file="${deploy_dir}/.env"
compose_file="${deploy_dir}/compose.prod.yaml"
retention_days="${BACKUP_RETENTION_DAYS:-14}"

if [[ ! "${retention_days}" =~ ^[1-9][0-9]*$ ]]; then
  echo "BACKUP_RETENTION_DAYS must be a positive integer (got '${retention_days}')." >&2
  exit 1
fi

if [[ "${install_cron}" == "true" ]]; then
  cron_file="/etc/cron.d/pace-it-central-backup"
  if [[ "${EUID}" -ne 0 ]]; then
    echo "Installing ${cron_file} requires root." >&2
    exit 1
  fi
  cat > "${cron_file}" <<EOF
# Managed by PACE IT Central backup.sh --install-cron
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root BACKUP_RETENTION_DAYS=${retention_days} bash ${script_path} ${deploy_dir} ${backup_dir} >> /var/log/pace-backup.log 2>&1
EOF
  chmod 644 "${cron_file}"
  echo "[OK] Installed daily backup cron at ${cron_file} (02:30, retention ${retention_days}d)."
  exit 0
fi

if [[ ! -f "${env_file}" ]]; then
  echo "Missing ${env_file}." >&2
  exit 1
fi

if [[ ! -f "${compose_file}" ]]; then
  echo "Missing ${compose_file}." >&2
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

pg_user="$(read_env_var POSTGRES_USER)"
pg_user="${pg_user:-pace}"
pg_db="$(read_env_var POSTGRES_DB)"
pg_db="${pg_db:-pace_digital_twin}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "${backup_dir}"
chmod 700 "${backup_dir}"

db_dump="${backup_dir}/pace-db-${timestamp}.dump"
config_tar="${backup_dir}/pace-config-${timestamp}.tar.gz"
sums_file="${backup_dir}/SHA256SUMS-${timestamp}.txt"

echo "[1/3] Dumping PostgreSQL database '${pg_db}'..."
docker compose --env-file "${env_file}" -f "${compose_file}" exec -T postgres \
  pg_dump -U "${pg_user}" -d "${pg_db}" --format=custom --compress=9 > "${db_dump}"
chmod 600 "${db_dump}"

if [[ ! -s "${db_dump}" ]]; then
  echo "Database dump is empty: ${db_dump}" >&2
  rm -f -- "${db_dump}"
  exit 1
fi

echo "[2/3] Archiving production config & TLS material..."
declare -a include_items=(".env")
[[ -d "${deploy_dir}/certs" ]] && include_items+=("certs")
[[ -d "${deploy_dir}/wazuh/certs" ]] && include_items+=("wazuh/certs")
[[ -d "${deploy_dir}/wazuh/credentials" ]] && include_items+=("wazuh/credentials")

tar -C "${deploy_dir}" -czf "${config_tar}" "${include_items[@]}"
chmod 600 "${config_tar}"

(
  cd "${backup_dir}"
  sha256sum "$(basename "${db_dump}")" "$(basename "${config_tar}")" > "$(basename "${sums_file}")"
)
chmod 600 "${sums_file}"

echo "[3/3] Pruning backups older than ${retention_days} days..."
find "${backup_dir}" -maxdepth 1 -type f \
  \( -name 'pace-db-*.dump' -o -name 'pace-config-*.tar.gz' -o -name 'SHA256SUMS-*.txt' \) \
  -mtime +"${retention_days}" -delete

echo "[OK] Backup complete:"
echo "  DB:     ${db_dump}"
echo "  Config: ${config_tar}"
echo "  SHA256: ${sums_file}"
