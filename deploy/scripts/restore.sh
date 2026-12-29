#!/usr/bin/env bash
set -euo pipefail

assume_yes=false
dump_file=""
deploy_dir=""

for arg in "$@"; do
  case "${arg}" in
    --yes|-y) assume_yes=true ;;
    -h|--help)
      echo "Usage: bash deploy/scripts/restore.sh <DUMP_FILE> [DEPLOY_DIR] [--yes]"
      exit 0
      ;;
    *)
      if [[ -z "${dump_file}" ]]; then
        dump_file="${arg}"
      elif [[ -z "${deploy_dir}" ]]; then
        deploy_dir="${arg}"
      else
        echo "Unexpected argument: ${arg}" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "${dump_file}" ]]; then
  echo "Usage: bash deploy/scripts/restore.sh <DUMP_FILE> [DEPLOY_DIR] [--yes]" >&2
  exit 1
fi

deploy_dir="${deploy_dir:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
env_file="${deploy_dir}/.env"
compose_file="${deploy_dir}/compose.prod.yaml"

if [[ ! -s "${dump_file}" ]]; then
  echo "Dump file not found or empty: ${dump_file}" >&2
  exit 1
fi

if [[ ! -f "${env_file}" || ! -f "${compose_file}" ]]; then
  echo "Missing ${env_file} or ${compose_file}." >&2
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

# Verify SHA256 checksum if matching SHA256SUMS-<timestamp>.txt exists.
dump_dir="$(dirname "${dump_file}")"
dump_base="$(basename "${dump_file}")"
if [[ "${dump_base}" =~ ^pace-db-([0-9TZ]+)\.dump$ ]]; then
  sums_file="${dump_dir}/SHA256SUMS-${BASH_REMATCH[1]}.txt"
  if [[ -f "${sums_file}" ]]; then
    echo "Verifying SHA256 checksum from ${sums_file}..."
    (
      cd "${dump_dir}"
      grep " ${dump_base}$" "$(basename "${sums_file}")" | sha256sum -c -
    )
  fi
fi

if [[ "${assume_yes}" != "true" ]]; then
  echo "WARNING: This will overwrite database '${pg_db}' using ${dump_file}."
  read -r -p "Type RESTORE to continue: " confirm
  if [[ "${confirm}" != "RESTORE" ]]; then
    echo "Aborted."
    exit 1
  fi
fi

echo "[1/4] Stopping application and workers..."
docker compose --env-file "${env_file}" -f "${compose_file}" stop app pdf-worker soc-triage-worker itam-sync-worker || true

echo "[2/4] Ensuring PostgreSQL is running and healthy..."
docker compose --env-file "${env_file}" -f "${compose_file}" up -d --wait postgres

echo "[3/4] Restoring database '${pg_db}'..."
docker compose --env-file "${env_file}" -f "${compose_file}" exec -T postgres \
  pg_restore -U "${pg_user}" -d "${pg_db}" --clean --if-exists --no-owner --no-privileges < "${dump_file}"

echo "[4/4] Starting application and workers..."
docker compose --env-file "${env_file}" -f "${compose_file}" up -d --no-build --wait --wait-timeout 180

echo "[OK] Database restored and stack is healthy."
