#!/usr/bin/env bash
# Trien khai VuaPhim (mac dinh gom Backend + Frontend + DNS + /phim18: PostgreSQL + Redis + Worker) bang 1 lenh tren VPS Ubuntu/Debian.
# Cach dung sau khi git clone:
#   sudo bash deploy/gcp_deploy.sh
# Tuy chon:
#   --data-dir /mnt/disks/rapphim-data   Gan duong dan o dia du lieu ben vung (GCP Persistent Disk)
#   --disk /dev/sdb                      Format (neu chua co filesystem) & mount tu dong o dia vao --data-dir
#   --with-adult                         Bat tuong minh ha tang /phim18 (mac dinh da bat; giu de tuong thich nguoc)
#   --no-adult                           Tat ha tang /phim18 (chi trien khai Backend + Frontend + DNS)
#   --prod-images                        Keo anh GHCR san co (docker-compose.prod.yml) thay vi build tai cho
#   --seed-dir /path/to/seed             Seed mot lan cac tep *.json (adult-warehouse, short-dramas...) vao app-data
#   --no-swap                            Khong tu tao swapfile 2GB

set -euo pipefail

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Vui long chay voi quyen sudo: sudo bash deploy/gcp_deploy.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="docker-compose.yml"
DATA_DIR=""
DISK_DEVICE=""
SEED_DIR=""
AUTO_SWAP=1
USE_PROD_IMAGES=0
WITH_ADULT=1
ADULT_EXPLICIT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --data-dir) DATA_DIR="${2:-}"; shift 2 ;;
    --disk) DISK_DEVICE="${2:-}"; shift 2 ;;
    --with-adult) WITH_ADULT=1; ADULT_EXPLICIT=1; shift ;;
    --no-adult) WITH_ADULT=0; ADULT_EXPLICIT=1; shift ;;
    --prod-images) USE_PROD_IMAGES=1; COMPOSE_FILE="docker-compose.prod.yml"; shift ;;
    --seed-dir) SEED_DIR="${2:-}"; shift 2 ;;
    --no-swap) AUTO_SWAP=0; shift ;;
    -h|--help)
      sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Tham so khong hop le: $1" >&2; exit 2 ;;
  esac
done

# Tu tat WITH_ADULT neu khong truyen co va .env hien co dat RAPPHIM_ADULT_INFRA_ENABLED=false|0
if [[ "$ADULT_EXPLICIT" == 0 && -f "$ROOT_DIR/.env" ]] \
  && grep -Eq '^RAPPHIM_ADULT_INFRA_ENABLED=(false|0)[[:space:]]*$' "$ROOT_DIR/.env"; then
  WITH_ADULT=0
fi

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
warn() { printf '\033[1;33m[CANH BAO] %s\033[0m\n' "$1"; }

# 1. Cai Docker Engine + Docker Compose v2 neu may chua co
install_docker_if_missing() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    systemctl enable --now docker >/dev/null 2>&1 || true
    return 0
  fi

  say "Dang cai dat Docker Engine & Docker Compose v2..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg openssl lsb-release util-linux e2fsprogs >/dev/null

  if ! command -v docker >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sh
  fi

  if ! docker compose version >/dev/null 2>&1; then
    apt-get install -y -qq docker-compose-plugin >/dev/null
  fi

  systemctl enable --now docker
}

# 2. Tao swap 2GB neu VPS it RAM (< 3.2GB) de tranh OOM khi build Next.js/Java
ensure_swap_for_build() {
  [[ "$AUTO_SWAP" == 1 ]] || return 0
  local mem_mb swap_mb
  mem_mb="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo)"
  swap_mb="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo)"
  if (( mem_mb + swap_mb < 3200 )) && [[ ! -f /swapfile ]]; then
    say "RAM + Swap hien tai (${mem_mb}+${swap_mb} MB) thap, dang tao /swapfile 2G..."
    if ! fallocate -l 2G /swapfile 2>/dev/null; then
      dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    fi
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
}

# 3. Gan o dia GCP Persistent Disk (neu truyen --disk) va chon DATA_DIR mac dinh
setup_data_disk() {
  if [[ -z "$DATA_DIR" ]]; then
    if mountpoint -q /mnt/disks/rapphim-data 2>/dev/null || [[ -n "$DISK_DEVICE" ]]; then
      DATA_DIR="/mnt/disks/rapphim-data"
    else
      DATA_DIR="/var/lib/rapphim-data"
    fi
  fi

  if [[ -n "$DISK_DEVICE" ]]; then
    if [[ ! -b "$DISK_DEVICE" ]]; then
      echo "Khong tim thay block device: $DISK_DEVICE" >&2
      exit 1
    fi
    say "Chuan bi o dia du lieu $DISK_DEVICE -> $DATA_DIR"
    if ! blkid "$DISK_DEVICE" >/dev/null 2>&1; then
      mkfs.ext4 -m 0 -E lazy_itable_init=0,lazy_journal_init=0,discard "$DISK_DEVICE"
    fi
    mkdir -p "$DATA_DIR"
    if ! mountpoint -q "$DATA_DIR"; then
      mount -o discard,defaults "$DISK_DEVICE" "$DATA_DIR"
    fi
    local uuid
    uuid="$(blkid -s UUID -o value "$DISK_DEVICE")"
    if [[ -n "$uuid" ]] && ! grep -q "$uuid" /etc/fstab; then
      echo "UUID=$uuid $DATA_DIR ext4 discard,defaults,nofail 0 2" >> /etc/fstab
    fi
  fi

  mkdir -p "$DATA_DIR/app-data"
  # Neu app-data tren disk dang trong ma repo co san backend/data thi seed 1 lan (bo qua *.tmp)
  if [[ -d "$ROOT_DIR/backend/data" && -z "$(ls -A "$DATA_DIR/app-data" 2>/dev/null)" ]]; then
    say "Seed du lieu ban dau tu backend/data -> $DATA_DIR/app-data"
    tar -cf - --exclude='*.tmp' -C "$ROOT_DIR/backend/data" . | tar -xf - -C "$DATA_DIR/app-data"
  fi
  # Neu truyen --seed-dir thi copy bo sung cac tep *.json chua ton tai (khong ghi de du lieu live)
  if [[ -n "$SEED_DIR" ]]; then
    if [[ ! -d "$SEED_DIR" ]]; then
      warn "Khong tim thay thu muc --seed-dir: $SEED_DIR"
    else
      say "Seed bo sung cac tep *.json chua co tu $SEED_DIR -> $DATA_DIR/app-data"
      for f in "$SEED_DIR"/*.json; do
        [[ -f "$f" ]] || continue
        local base
        base="$(basename "$f")"
        if [[ ! -f "$DATA_DIR/app-data/$base" ]]; then
          cp -n "$f" "$DATA_DIR/app-data/$base"
          echo "  + $base"
        fi
      done
    fi
  fi
  if [[ "$WITH_ADULT" == 1 ]]; then
    mkdir -p "$DATA_DIR/pgdata" "$DATA_DIR/redisdata"
  fi
  say "Thu muc du lieu ben vung: $DATA_DIR/app-data"
}

# 4. Khoi tao .env an toan (sinh ngau nhien cac secret con trong, giu nguyen gia tri da dat)
# Cap nhat hoac them KEY=VALUE vao .env an toan voi ky tu dac biet (|, &, \, /)
upsert_env_key() {
  local key="$1" val="$2" file="$3"
  local tmp
  tmp="$(mktemp "${file}.XXXXXX")"
  ENV_KEY="$key" ENV_VAL="$val" awk '
    BEGIN { k = ENVIRON["ENV_KEY"]; v = ENVIRON["ENV_VAL"]; prefix = k "="; len = length(prefix); found = 0 }
    substr($0, 1, len) == prefix {
      if (!found) { print prefix v; found = 1 }
      next
    }
    { print }
    END { if (!found) print prefix v }
  ' "$file" > "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

read_env_val() {
  local key="$1" file="$2" default="${3:-}" val=""
  if [[ -f "$file" ]]; then
    # Lay dong cuoi cung (tail -n1) de khop voi quy tac uu tien cua Docker Compose neu .env trung key
    val="$(grep -E "^${key}=" "$file" | tail -n1 | cut -d= -f2- || true)"
    val="${val%$'\r'}"
    if [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
      val="${val:1:${#val}-2}"
    fi
  fi
  printf '%s' "${val:-$default}"
}

set_env_if_empty() {
  local key="$1" val="$2" file="$3"
  if grep -qE "^${key}=" "$file"; then
    local cur
    cur="$(read_env_val "$key" "$file" "")"
    if [[ -z "${cur// /}" ]]; then
      upsert_env_key "$key" "$val" "$file"
    fi
  else
    printf '%s=%s\n' "$key" "$val" >> "$file"
  fi
}

detect_public_ip() {
  curl -fsS --max-time 2 -H "Metadata-Flavor: Google" \
    "http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip" 2>/dev/null \
    || curl -fsS --max-time 3 "https://api.ipify.org" 2>/dev/null \
    || hostname -I | awk '{print $1}'
}

bootstrap_env() {
  (
    umask 077
    local env_file="$ROOT_DIR/.env"
    if [[ ! -f "$env_file" ]]; then
      cp "$ROOT_DIR/.env.example" "$env_file"
    fi

    local pub_ip web_port
    web_port="$(read_env_val WEB_PORT "$env_file" 7100)"
    pub_ip="$(detect_public_ip || true)"

    # Chuan hoa CRLF tu file .env sua tren Windows de khong dinh \r vao gia tri
    sed -i 's/\r$//' "$env_file"
    set_env_if_empty "ADMIN_TOKEN" "$(openssl rand -hex 24)" "$env_file"
    set_env_if_empty "VIEWER_SESSION_SECRET" "$(openssl rand -hex 32)" "$env_file"
    set_env_if_empty "ADMIN_SESSION_SECRET" "$(openssl rand -hex 32)" "$env_file"
    set_env_if_empty "OPAQUE_URL_SECRET" "$(openssl rand -hex 32)" "$env_file"
    set_env_if_empty "SPRINGDOC_ENABLED" "false" "$env_file"
    set_env_if_empty "ACTUATOR_HEALTH_DETAILS" "never" "$env_file"
    set_env_if_empty "RAPPHIM_TRUSTED_PROXIES" "127.0.0.1/32,172.16.0.0/12" "$env_file"

    if [[ "$WITH_ADULT" == 1 ]]; then
      set_env_if_empty "RAPPHIM_APP_DB_ENABLED" "true" "$env_file"
      set_env_if_empty "RAPPHIM_ADULT_INFRA_ENABLED" "true" "$env_file"
      set_env_if_empty "ADULT_ENABLED" "true" "$env_file"
      set_env_if_empty "POSTGRES_PASSWORD" "$(openssl rand -hex 24)" "$env_file"
      set_env_if_empty "REDIS_PASSWORD" "$(openssl rand -hex 24)" "$env_file"
      set_env_if_empty "REDIS_MAXMEMORY" "256mb" "$env_file"
      set_env_if_empty "ADULT_GATE_SECRET" "$(openssl rand -hex 32)" "$env_file"
      set_env_if_empty "ADULT_KYC_ENCRYPTION_KEY" "$(openssl rand -hex 32)" "$env_file"
      set_env_if_empty "WORKER_SHARED_SECRET" "$(openssl rand -hex 32)" "$env_file"
    fi

    if [[ -n "$pub_ip" ]]; then
      local cur_url
      cur_url="$(read_env_val PUBLIC_WEB_URL "$env_file" "")"
      if [[ -z "${cur_url// /}" || "$cur_url" == *"192.168."* || "$cur_url" == *"localhost"* ]]; then
        upsert_env_key "PUBLIC_WEB_URL" "http://${pub_ip}:${web_port}" "$env_file"
      fi
    fi

    chmod 600 "$env_file"
  )
}

# 5. Ghi docker-compose.override.yml tro volumes ve disk host & cap quyen cho container non-root
write_data_override() {
  # Chan truong hop DATA_DIR rong hoac tro ve '/' truoc khi chown -R.
  if [[ -z "$DATA_DIR" || "$DATA_DIR" != /* || "$DATA_DIR" =~ ^/+$ ]]; then
    echo "DATA_DIR khong hop le: '$DATA_DIR'" >&2
    exit 1
  fi
  local host_data="${DATA_DIR%/}/app-data"
  if [[ "$WITH_ADULT" == 1 ]]; then
    local pg_data="${DATA_DIR%/}/pgdata"
    local redis_data="${DATA_DIR%/}/redisdata"
    cat > "$ROOT_DIR/docker-compose.override.yml" <<EOF
services:
  backend:
    volumes:
      - ${host_data}:/app/data
  postgres:
    volumes:
      - ${pg_data}:/var/lib/postgresql/data
  redis:
    volumes:
      - ${redis_data}:/data
EOF
  else
    cat > "$ROOT_DIR/docker-compose.override.yml" <<EOF
services:
  backend:
    volumes:
      - ${host_data}:/app/data
EOF
  fi

  # Giu git pull sach se khi tao tep override cuc bo tren VPS
  if [[ -d "$ROOT_DIR/.git/info" ]]; then
    grep -qxF 'docker-compose.override.yml' "$ROOT_DIR/.git/info/exclude" 2>/dev/null \
      || echo 'docker-compose.override.yml' >> "$ROOT_DIR/.git/info/exclude"
  fi

  # Kiem tra UID/GID thuc te trong image de cap quyen ghi chinh xac (chown truoc khi chay container)
  local backend_img="rapphim-backend:latest"
  if [[ "$USE_PROD_IMAGES" == 1 ]]; then
    backend_img="$(grep -E '^[[:space:]]*image:[[:space:]]*.*rapphim-backend' "$ROOT_DIR/$COMPOSE_FILE" | head -n1 | awk '{print $2}' || echo 'rapphim-backend:latest')"
    local img_tag
    img_tag="$(read_env_val TAG "$ROOT_DIR/.env" latest)"
    backend_img="${backend_img//\$\{TAG:-latest\}/${img_tag:-latest}}"
  fi
  if docker image inspect "$backend_img" >/dev/null 2>&1; then
    local ids uid gid
    if ! ids="$(docker run --rm --entrypoint sh "$backend_img" -c 'echo "$(id -u rapphim):$(id -g rapphim)"' 2>/dev/null)"; then
      warn "Khong doc duoc UID:GID rapphim tu ${backend_img}; fallback ve 100:101."
      ids="100:101"
    fi
    uid="${ids%%:*}"
    gid="${ids##*:}"
    chown -R "${uid}:${gid}" "$host_data"
  else
    chmod 750 "$host_data"
    warn "Chua co image ${backend_img}; tam dat chmod 750 cho ${host_data} (se chown dung UID:GID sau khi pull/build)."
  fi

  if [[ "$WITH_ADULT" == 1 ]]; then
    local pg_ids="70:70"
    if docker image inspect postgres:16-alpine >/dev/null 2>&1; then
      pg_ids="$(docker run --rm --entrypoint sh postgres:16-alpine -c 'echo "$(id -u postgres):$(id -g postgres)"' 2>/dev/null || echo '70:70')"
    fi
    chown -R "$pg_ids" "$DATA_DIR/pgdata"
    chmod 700 "$DATA_DIR/pgdata"

    local redis_ids="999:1000"
    if docker image inspect redis:7-alpine >/dev/null 2>&1; then
      redis_ids="$(docker run --rm --entrypoint sh redis:7-alpine -c 'echo "$(id -u redis):$(id -g redis)"' 2>/dev/null || echo '999:1000')"
    fi
    chown -R "$redis_ids" "$DATA_DIR/redisdata"
  fi
}

# Dong bo mat khau PostgreSQL (khong in ra log) theo dung env ma container da nhan tu Docker Compose
verify_and_sync_postgres_auth() {
  local -a compose_cmd=("$@")
  local pg_user pg_db
  pg_user="$(read_env_val POSTGRES_USER .env rapphim)"
  pg_db="$(read_env_val POSTGRES_DB .env vuaphim)"

  # Cho Postgres chap nhan ket noi
  local pg_ready=0
  for _ in $(seq 1 20); do
    if "${compose_cmd[@]}" exec -T postgres pg_isready -U "$pg_user" -d "$pg_db" >/dev/null 2>&1; then
      pg_ready=1
      break
    fi
    sleep 2
  done
  if [[ "$pg_ready" != 1 ]]; then
    warn "PostgreSQL chua san sang sau 40s (pg_isready that bai)."
    return 1
  fi

  # Doc truc tiep $POSTGRES_USER / $POSTGRES_DB / $POSTGRES_PASSWORD ben trong container
  # va kiem tra qua IP bridge (hostname -i) thay vi 127.0.0.1 vi pg_hba.conf mac dinh cua
  # postgres:16-alpine dat `host all all 127.0.0.1/32 trust` (bo qua kiem tra mat khau).
  if "${compose_cmd[@]}" exec -T postgres sh -c '
    set -eu
    user="${POSTGRES_USER:-$1}"
    db="${POSTGRES_DB:-$2}"
    pw="${POSTGRES_PASSWORD:-}"
    [ -n "$pw" ] || { echo "POSTGRES_PASSWORD trong container dang trong." >&2; exit 2; }
    pg_ip="$(hostname -i | awk "{print \$1}")"
    [ -n "$pg_ip" ] && [ "$pg_ip" != "127.0.0.1" ] || { echo "Khong lay duoc IP bridge cua container postgres (pg_ip=$pg_ip)." >&2; exit 3; }
    if PGPASSWORD="$pw" psql -h "$pg_ip" -U "$user" -d "$db" -tAc "SELECT 1;" >/dev/null 2>&1; then
      exit 0
    fi
    echo "[CANH BAO] Mat khau PostgreSQL tren pgdata cu khong khop env container; dang dong bo lai..." >&2
    user_esc="$(printf "%s" "$user" | awk "BEGIN{ORS=\"\"} { gsub(/\"/, \"\\\"\\\"\"); printf \"%s\", \$0 }")"
    pw_sql="$(printf "%s" "$pw" | awk "BEGIN{ORS=\"\"; q=sprintf(\"%c\",39)} { if (NR>1) printf \"\\n\"; gsub(q, q q); printf \"%s\", \$0 } END{if (NR==0) printf \"\"}")"
    {
      printf "SET standard_conforming_strings = on;\n"
      printf "ALTER USER \"%s\" WITH PASSWORD '\''%s'\'';\n" "$user_esc" "$pw_sql"
    } | psql -v ON_ERROR_STOP=1 -U "$user" -d "$db" >/dev/null
    PGPASSWORD="$pw" psql -h "$pg_ip" -U "$user" -d "$db" -tAc "SELECT 1;" >/dev/null 2>&1
  ' _ "$pg_user" "$pg_db"; then
    if [[ "${SKIP_BACKEND_RESTART:-0}" != 1 ]]; then
      "${compose_cmd[@]}" restart backend >/dev/null 2>&1 || true
    fi
    return 0
  fi
  warn "Khong the dong bo / xac thuc mat khau PostgreSQL qua IP bridge (scram-sha-256)."
  return 1
}

# 6. Chay compose & cho healthcheck
main() {
  say "Bat dau trien khai VuaPhim tai $ROOT_DIR (WITH_ADULT=${WITH_ADULT})"
  install_docker_if_missing
  ensure_swap_for_build
  setup_data_disk
  bootstrap_env

  cd "$ROOT_DIR"

  local compose_files=(-f "$COMPOSE_FILE")
  if [[ "$WITH_ADULT" == 1 ]]; then
    compose_files+=(-f docker-compose.adult.yml)
  fi

  write_data_override

  if [[ "$USE_PROD_IMAGES" == 1 ]]; then
    say "Dang keo image san co & kiem tra cau hinh..."
    local worker_uses_ghcr=0
    if [[ "$WITH_ADULT" == 1 ]] \
      && awk '/^  adult-worker:/{f=1; next} f && /^  [^ ]/{f=0} f && /^[[:space:]]+image:[[:space:]]*ghcr\.io\//{found=1} END{exit !found}' "$ROOT_DIR/docker-compose.adult.yml"; then
      worker_uses_ghcr=1
    fi

    if [[ "$WITH_ADULT" == 1 && "$worker_uses_ghcr" == 0 ]]; then
      docker compose "${compose_files[@]}" -f docker-compose.override.yml pull --ignore-pull-failures || true
      docker compose "${compose_files[@]}" -f docker-compose.override.yml build adult-worker
    else
      if ! docker compose "${compose_files[@]}" -f docker-compose.override.yml pull; then
        if [[ "$WITH_ADULT" == 1 && "$worker_uses_ghcr" == 1 ]]; then
          warn "Khong keo duoc anh GHCR (neu rapphim-adult-worker chua duoc publish len GHCR hoac dang private, hay chay workflow publish-images.yml & mo public goi truoc; tranh build tren VPS nho tru khi VPS du RAM)."
        fi
        exit 1
      fi
    fi
    write_data_override
  else
    say "Dang build anh & chuan bi khoi dong..."
    docker compose "${compose_files[@]}" -f docker-compose.override.yml build
    write_data_override
  fi

  docker compose --env-file "$ROOT_DIR/.env" "${compose_files[@]}" -f docker-compose.override.yml config -q
  if [[ "$WITH_ADULT" == 1 ]]; then
    # Khoi dong va dong bo mat khau PostgreSQL truoc khi bat backend (tranh backend fail-fast trong AppDbConfig)
    docker compose --env-file "$ROOT_DIR/.env" "${compose_files[@]}" -f docker-compose.override.yml up -d dns postgres redis
    SKIP_BACKEND_RESTART=1 verify_and_sync_postgres_auth docker compose --env-file "$ROOT_DIR/.env" "${compose_files[@]}" -f docker-compose.override.yml
  fi
  if ! docker compose --env-file "$ROOT_DIR/.env" "${compose_files[@]}" -f docker-compose.override.yml up -d --force-recreate --remove-orphans; then
    warn "Khoi dong compose that bai. Trang thai & log cuoi cua rapphim-backend:"
    docker inspect --format 'status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' rapphim-backend 2>/dev/null || true
    docker logs --tail 80 rapphim-backend 2>&1 || true
    exit 1
  fi

  # In trang thai ap dung cac bien quan trong trong .env (TUYET DOI khong in gia tri bi mat)
  say "Trang thai cac bien .env quan trong (SET/EMPTY):"
  for k in ADMIN_TOKEN ADMIN_USERNAME ADMIN_PASSWORD RAPPHIM_TRUSTED_PROXIES RAPPHIM_CATALOG_API_URL ADULT_ENABLED RAPPHIM_APP_DB_ENABLED RAPPHIM_ADULT_INFRA_ENABLED ADULT_R2_ENDPOINT ADULT_R2_BUCKET ADULT_R2_PUBLIC_DOMAIN ADULT_R2_ACCESS_KEY ADULT_R2_SECRET_KEY PUBLIC_WEB_URL; do
    if [[ -n "$(read_env_val "$k" "$ROOT_DIR/.env" "")" ]]; then
      echo "  [SET]   $k"
    else
      echo "  [EMPTY] $k"
    fi
  done

  say "Cho Backend (:8080) & Frontend (:3000) san sang..."
  local web_port backend_port ok=0
  web_port="$(read_env_val WEB_PORT .env 7100)"
  backend_port="$(read_env_val BACKEND_PORT .env 7101)"

  for _ in $(seq 1 40); do
    if curl -fsS --max-time 4 "http://127.0.0.1:${backend_port}/actuator/health" >/dev/null 2>&1 \
      && curl -fsS --max-time 4 "http://127.0.0.1:${web_port}/login" >/dev/null 2>&1; then
      ok=1
      break
    fi
    sleep 3
  done

  if [[ "$ok" == 1 && "$WITH_ADULT" == 1 ]]; then
    say "Kiem tra PostgreSQL (schema app + /phim18) & Redis (volatile-lru)..."
    local pg_user pg_db app_tables
    pg_user="$(read_env_val POSTGRES_USER .env rapphim)"
    pg_db="$(read_env_val POSTGRES_DB .env vuaphim)"
    if docker compose "${compose_files[@]}" -f docker-compose.override.yml exec -T postgres \
      pg_isready -U "$pg_user" -d "$pg_db" >/dev/null 2>&1; then
      if app_tables="$(docker compose "${compose_files[@]}" -f docker-compose.override.yml exec -T postgres \
        psql -U "$pg_user" -d "$pg_db" -tAc \
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='app';" 2>/dev/null | tr -d '[:space:]')"; then
        echo " - Schema 'app' tables: ${app_tables}"
        if [[ "${app_tables:-0}" == "0" ]]; then
          warn "Schema 'app' chua co bang nao. Kiem tra log: docker logs rapphim-backend 2>&1 | grep app-db"
        fi
      else
        warn "Khong truy van duoc so bang trong schema 'app' (psql that bai)."
      fi
    else
      warn "PostgreSQL chua san sang khi kiem tra schema 'app' (pg_isready that bai)."
    fi
    local redis_ping redis_policy
    if ! redis_ping="$(docker compose "${compose_files[@]}" -f docker-compose.override.yml exec -T redis redis-cli ping 2>/dev/null)"; then
      warn "Khong ket noi duoc Redis (redis-cli ping that bai)."
    elif [[ "$redis_ping" != *PONG* ]]; then
      warn "Redis ping khong tra ve PONG."
    fi
    if redis_policy="$(docker compose "${compose_files[@]}" -f docker-compose.override.yml exec -T redis redis-cli CONFIG GET maxmemory-policy 2>/dev/null)"; then
      if ! printf '%s\n' "$redis_policy" | grep -q 'volatile-lru'; then
        warn "Redis chua dung volatile-lru."
      fi
    else
      warn "Khong doc duoc CONFIG GET maxmemory-policy tu Redis."
    fi

    # Kiem tra public-config cua /phim18 (moviesEnabled/reelsEnabled/hentaiEnabled khong lo tren endpoint cong khai)
    local adult_cfg_json
    if adult_cfg_json="$(curl -fsS --max-time 5 "http://127.0.0.1:${backend_port}/api/v1/adult/public-config" 2>/dev/null)"; then
      if ! printf '%s' "$adult_cfg_json" | grep -Eq '"enabled"[[:space:]]*:[[:space:]]*true'; then
        warn "Adult public-config bao enabled != true. Kiem tra cau hinh /phim18 trong trang quan tri."
      fi
      echo " - Adult Config  : OK (luu y: moviesEnabled/reelsEnabled/hentaiEnabled chi xem duoc qua API quan tri)"
    else
      warn "Khong doc duoc http://127.0.0.1:${backend_port}/api/v1/adult/public-config"
    fi
  fi

  if [[ "$ok" == 1 ]]; then
    local sd_json sd_total
    if sd_json="$(curl -fsS --max-time 5 "http://127.0.0.1:${backend_port}/api/v1/movies/short-dramas/hub" 2>/dev/null)"; then
      sd_total="$(printf '%s' "$sd_json" | sed -n 's/.*"totalCount"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n1)"
      echo " - Short Dramas  : totalCount=${sd_total:-unknown}"
      if [[ "${sd_total:-0}" == "0" ]]; then
        warn "Kho Phim Ngan dang 0 phim (neu moi khoi dong co the dang warm-up nen; xem log: docker logs rapphim-backend 2>&1 | grep short-dramas)."
      fi
    else
      warn "Khong doc duoc http://127.0.0.1:${backend_port}/api/v1/movies/short-dramas/hub"
    fi
  fi

  docker compose "${compose_files[@]}" -f docker-compose.override.yml ps
  local pub_url
  pub_url="$(read_env_val PUBLIC_WEB_URL .env "http://localhost:${web_port}")"

  if [[ "$ok" == 1 ]]; then
    say "TRIEN KHAI THANH CONG!"
    echo " - Web URL       : $pub_url"
    echo " - Admin URL     : ${pub_url%/}/mralex/no1/superadmin"
    echo " - Backend Health: http://127.0.0.1:${backend_port}/actuator/health (chi mo noi bo localhost)"
    echo " - Thu muc Data  : ${DATA_DIR}/app-data"
    if [[ "$WITH_ADULT" == 1 ]]; then
      echo " - PG Data Disk  : ${DATA_DIR}/pgdata"
      echo " - Redis Disk    : ${DATA_DIR}/redisdata"
      local r2_ep
      r2_ep="$(read_env_val ADULT_R2_ENDPOINT .env "")"
      if [[ -z "${r2_ep// /}" ]]; then
        warn "Chua dien ADULT_R2_ENDPOINT / ADULT_R2_* trong .env (upload R2/worker tam dung fallback cuc bo cho toi khi ban dien va chay lai compose)."
      fi
      local backup_bucket backup_ep backup_on_deploy
      backup_bucket="$(read_env_val BACKUP_R2_BUCKET .env "")"
      backup_ep="$(read_env_val BACKUP_R2_ENDPOINT .env "")"
      backup_on_deploy="$(read_env_val BACKUP_ON_DEPLOY .env "")"
      if [[ -n "${backup_bucket// /}" && -n "${backup_ep// /}" ]]; then
        if [[ "${backup_on_deploy:-0}" == "1" && -f "$SCRIPT_DIR/backup_pg_to_r2.sh" ]]; then
          say "Chay backup PostgreSQL len R2..."
          bash "$SCRIPT_DIR/backup_pg_to_r2.sh" || warn "Backup PostgreSQL len R2 that bai (khong chan deploy)."
        else
          echo " - PG Backup R2  : da cau hinh. Goi y cron: 0 3 * * * /bin/bash $SCRIPT_DIR/backup_pg_to_r2.sh"
        fi
      fi
    fi
    echo " - Admin Token   : bien ADMIN_TOKEN trong .env (khong phai RAPPHIM_ADMIN_TOKEN; khong in ra man hinh)"
    echo " - Tep cau hinh  : $ROOT_DIR/.env (sau khi sua .env, chay: sudo docker compose up -d)"
    if [[ "$WITH_ADULT" == 1 || "$USE_PROD_IMAGES" == 1 ]]; then
      echo " - Ap dung lai   : sudo docker compose ${compose_files[*]} -f docker-compose.override.yml up -d"
    fi
    echo " - Bao mat 1     : Cau hinh Nginx + mTLS Cloudflare theo deploy/nginx-cloudflare.conf.example"
    echo " - Bao mat 2     : Gioi han firewall chi cho IP Cloudflare bang deploy/ufw_cloudflare_only.sh (dry-run mac dinh)"
    echo " - Bao mat 3     : Cau hinh BACKUP_R2_* trong .env de sao luu PostgreSQL ma hoa len R2"
  else
    warn "Container da khoi dong nhung chua phan hoi kip sau 120s. Xem log:"
    echo "  cd $ROOT_DIR && docker compose ${compose_files[*]} -f docker-compose.override.yml logs --tail 80 -f"
    exit 1
  fi
}

main "$@"
