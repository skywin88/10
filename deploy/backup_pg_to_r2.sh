#!/usr/bin/env bash
# Sao luu PostgreSQL (rapphim-postgres) dang custom format va tai len bucket R2 rieng.
# Tu dong bo qua (exit 0) neu chua cau hinh BACKUP_R2_BUCKET / BACKUP_R2_ENDPOINT hoac thieu aws/rclone.
# Tuy chon ma hoa: BACKUP_AGE_RECIPIENT (age) hoac BACKUP_GPG_PASSPHRASE_FILE (gpg).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${BACKUP_ENV_FILE:-$ROOT_DIR/.env}"

read_env_val() {
  local key="$1" default="${2:-}" val=""
  if [[ -n "${!key:-}" ]]; then
    printf '%s' "${!key}"
    return 0
  fi
  if [[ -f "$ENV_FILE" ]]; then
    val="$(grep -E "^${key}=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true)"
    val="${val%$'\r'}"
    if [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
      val="${val:1:${#val}-2}"
    fi
  fi
  printf '%s' "${val:-$default}"
}

PG_CONTAINER="$(read_env_val PG_CONTAINER rapphim-postgres)"
PG_USER="$(read_env_val POSTGRES_USER rapphim)"
PG_DB="$(read_env_val POSTGRES_DB vuaphim)"
BACKUP_R2_BUCKET="$(read_env_val BACKUP_R2_BUCKET "")"
BACKUP_R2_ENDPOINT="$(read_env_val BACKUP_R2_ENDPOINT "")"
BACKUP_R2_PREFIX="$(read_env_val BACKUP_R2_PREFIX pg-backups)"
BACKUP_R2_ACCESS_KEY="$(read_env_val BACKUP_R2_ACCESS_KEY "")"
BACKUP_R2_SECRET_KEY="$(read_env_val BACKUP_R2_SECRET_KEY "")"
BACKUP_RCLONE_REMOTE="$(read_env_val BACKUP_RCLONE_REMOTE "")"
BACKUP_AGE_RECIPIENT="$(read_env_val BACKUP_AGE_RECIPIENT "")"
BACKUP_GPG_PASSPHRASE_FILE="$(read_env_val BACKUP_GPG_PASSPHRASE_FILE "")"

if [[ -z "${BACKUP_R2_BUCKET// /}" || ( -z "${BACKUP_R2_ENDPOINT// /}" && -z "${BACKUP_RCLONE_REMOTE// /}" ) ]]; then
  echo "[SKIP] Chua cau hinh BACKUP_R2_BUCKET va BACKUP_R2_ENDPOINT (hoac BACKUP_RCLONE_REMOTE)."
  exit 0
fi

if ! command -v aws >/dev/null 2>&1 && ! command -v rclone >/dev/null 2>&1; then
  echo "[SKIP] Khong tim thay 'aws' CLI hay 'rclone' tren may."
  exit 0
fi

# Chan path traversal '..' va loai bo dau '/' thua o dau/cuoi BACKUP_R2_PREFIX.
if [[ "$BACKUP_R2_PREFIX" == *".."* ]]; then
  echo "[LOI] BACKUP_R2_PREFIX khong duoc chua '..': $BACKUP_R2_PREFIX" >&2
  exit 1
fi
prefix_clean="$BACKUP_R2_PREFIX"
while [[ "$prefix_clean" == /* ]]; do prefix_clean="${prefix_clean#/}"; done
while [[ "$prefix_clean" == */ ]]; do prefix_clean="${prefix_clean%/}"; done

ts="$(date -u +%Y%m%dT%H%M%SZ)"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

dump_file="${tmp_dir}/${PG_DB}_${ts}.dump"
upload_file="$dump_file"

docker exec "$PG_CONTAINER" pg_dump -Fc -U "$PG_USER" "$PG_DB" > "$dump_file"
if [[ ! -s "$dump_file" ]]; then
  echo "[LOI] Tep dump rong." >&2
  exit 1
fi

if [[ -n "$BACKUP_AGE_RECIPIENT" ]]; then
  if ! command -v age >/dev/null 2>&1; then
    echo "[LOI] Da dat BACKUP_AGE_RECIPIENT nhung thieu lenh 'age'." >&2
    exit 1
  fi
  upload_file="${dump_file}.age"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$upload_file" "$dump_file"
  rm -f "$dump_file"
elif [[ -n "$BACKUP_GPG_PASSPHRASE_FILE" ]]; then
  if ! command -v gpg >/dev/null 2>&1; then
    echo "[LOI] Da dat BACKUP_GPG_PASSPHRASE_FILE nhung thieu lenh 'gpg'." >&2
    exit 1
  fi
  if [[ ! -f "$BACKUP_GPG_PASSPHRASE_FILE" ]]; then
    echo "[LOI] Khong tim thay BACKUP_GPG_PASSPHRASE_FILE." >&2
    exit 1
  fi
  upload_file="${dump_file}.gpg"
  gpg --batch --yes --symmetric --cipher-algo AES256 \
    --passphrase-file "$BACKUP_GPG_PASSPHRASE_FILE" \
    -o "$upload_file" "$dump_file"
  rm -f "$dump_file"
else
  echo "[CANH BAO] Tai len ban sao luu CHUA ma hoa (chua dat BACKUP_AGE_RECIPIENT hoac BACKUP_GPG_PASSPHRASE_FILE)." >&2
fi

if [[ -n "$prefix_clean" ]]; then
  remote_key="${prefix_clean}/$(basename "$upload_file")"
else
  remote_key="$(basename "$upload_file")"
fi

if [[ -n "$BACKUP_RCLONE_REMOTE" ]] && command -v rclone >/dev/null 2>&1; then
  rclone copyto "$upload_file" "${BACKUP_RCLONE_REMOTE}:${BACKUP_R2_BUCKET}/${remote_key}"
elif command -v aws >/dev/null 2>&1 && [[ -n "$BACKUP_R2_ENDPOINT" ]]; then
  # Export trong subshell de tranh lo AWS_SECRET_ACCESS_KEY tren /proc/<pid>/cmdline.
  (
    if [[ -n "$BACKUP_R2_ACCESS_KEY" && -n "$BACKUP_R2_SECRET_KEY" ]]; then
      export AWS_ACCESS_KEY_ID="$BACKUP_R2_ACCESS_KEY"
      export AWS_SECRET_ACCESS_KEY="$BACKUP_R2_SECRET_KEY"
    fi
    exec aws s3 cp --only-show-errors \
      --region auto \
      --endpoint-url "$BACKUP_R2_ENDPOINT" \
      "$upload_file" "s3://${BACKUP_R2_BUCKET}/${remote_key}"
  )
else
  echo "[SKIP] Thieu cau hinh endpoint/remote phu hop voi cong cu hien co."
  exit 0
fi

echo "[OK] Da sao luu ${PG_DB} -> ${BACKUP_R2_BUCKET}/${remote_key}"
