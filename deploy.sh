#!/usr/bin/env bash
#
# Dua RapPhim len homelab va dung lai bang Docker.
#
#   ./deploy.sh                 # gui ma nguon, build lai, khoi dong (kem /phim18)
#   ./deploy.sh --with-adult    # bat tuong minh ha tang /phim18 (postgres, redis, adult-worker)
#   ./deploy.sh --no-adult      # chi trien khai site chinh (bo qua /phim18)
#   ./deploy.sh --no-build      # chi gui ma nguon roi khoi dong lai
#   ./deploy.sh --logs          # xem log dang chay
#
# May dich chua cai rsync nen dung tar qua SSH - chi can co san tar hai dau.

set -euo pipefail

# --------------------------------------------------------------- cau hinh
SSH_HOST="${SSH_HOST:-nqatech@192.168.100.169}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/acer-nitro}"
REMOTE_DIR="${REMOTE_DIR:-rapphim}"

# Dia chi de kiem tra sau khi dung lai. Doc tu .env neu co de khoi khai bao hai lan.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
read_env_val() {
  local key="$1" file="$2" default="${3:-}" val=""
  if [[ -f "$file" ]]; then
    val="$(grep -E "^${key}=" "$file" | tail -n1 | cut -d= -f2- || true)"
    val="${val%$'\r'}"
    if [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
      val="${val:1:${#val}-2}"
    fi
  fi
  printf '%s' "${val:-$default}"
}
WEB_PORT="$(read_env_val WEB_PORT "$HERE/.env" 7100)"
BACKEND_PORT="$(read_env_val BACKEND_PORT "$HERE/.env" 7101)"
WEB_URL="http://$(echo "$SSH_HOST" | cut -d@ -f2):${WEB_PORT}"

BUILD=1
LOGS_ONLY=0
ADULT_FLAG=""
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    --with-adult) ADULT_FLAG="on" ;;
    --no-adult) ADULT_FLAG="off" ;;
    --logs) LOGS_ONLY=1 ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Tham so la: $arg" >&2; exit 2 ;;
  esac
done

ssh_run() { ssh -i "$SSH_KEY" -o BatchMode=yes "$SSH_HOST" "$@"; }

say() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }

WITH_ADULT=1
COMPOSE_ARGS=""
resolve_compose_args() {
  WITH_ADULT=1
  if [[ "$ADULT_FLAG" == "off" ]]; then
    WITH_ADULT=0
  elif [[ "$ADULT_FLAG" == "on" ]]; then
    WITH_ADULT=1
  elif ssh_run "grep -Eq '^RAPPHIM_ADULT_INFRA_ENABLED=(false|0)[[:space:]]*$' ~/$REMOTE_DIR/.env 2>/dev/null" \
    || { [[ -f "$HERE/.env" ]] && grep -Eq '^RAPPHIM_ADULT_INFRA_ENABLED=(false|0)[[:space:]]*$' "$HERE/.env"; }; then
    WITH_ADULT=0
  fi

  if [[ "$WITH_ADULT" == 1 ]]; then
    COMPOSE_ARGS="-f docker-compose.yml -f docker-compose.adult.yml"
  else
    COMPOSE_ARGS=""
  fi
}

# Sinh secret phien dang nhap va /phim18 tren may dich neu con trong, giu nguyen gia tri da dat va khong in ra log.
ensure_remote_env() {
  local with_adult="${1:-1}"
  ssh_run "bash -s -- '$REMOTE_DIR' '$with_adult'" <<'EOF'
set -euo pipefail
remote_dir="$1"
with_adult="$2"
env_file="$HOME/$remote_dir/.env"
umask 077
touch "$env_file"

command -v openssl >/dev/null 2>&1 || {
  echo "Thieu openssl tren may dich de sinh khoa bao mat." >&2
  exit 1
}

set_env_if_empty() {
  local key="$1" bytes="$2"
  if grep -qE "^${key}=" "$env_file"; then
    local cur
    cur="$(grep -E "^${key}=" "$env_file" | tail -n1 | cut -d= -f2-)"
    if [[ -z "${cur//[[:space:]]/}" ]]; then
      local val
      val="$(openssl rand -hex "$bytes")"
      sed -i "s|^${key}=.*|${key}=${val}|" "$env_file"
    fi
  else
    printf '%s=%s\n' "$key" "$(openssl rand -hex "$bytes")" >> "$env_file"
  fi
}

set_env_default() {
  local key="$1" val="$2"
  if grep -qE "^${key}=" "$env_file"; then
    local cur
    cur="$(grep -E "^${key}=" "$env_file" | tail -n1 | cut -d= -f2-)"
    cur="${cur%$'\r'}"
    if [[ -z "${cur//[[:space:]]/}" ]]; then
      sed -i "s|^${key}=.*|${key}=${val}|" "$env_file"
    fi
  else
    printf '%s=%s\n' "$key" "$val" >> "$env_file"
  fi
}

set_env_if_empty VIEWER_SESSION_SECRET 32
set_env_if_empty ADMIN_SESSION_SECRET 32

if [[ "$with_adult" == 1 ]]; then
  set_env_default RAPPHIM_APP_DB_ENABLED true
  set_env_default RAPPHIM_ADULT_INFRA_ENABLED true
  set_env_default ADULT_ENABLED true

  set_env_if_empty POSTGRES_PASSWORD 24
  set_env_if_empty REDIS_PASSWORD 24
  set_env_if_empty ADULT_GATE_SECRET 32
  set_env_if_empty ADULT_KYC_ENCRYPTION_KEY 32
  set_env_if_empty WORKER_SHARED_SECRET 32
fi
chmod 600 "$env_file"
EOF
}

# --------------------------------------------------------------- xem log roi thoi
if [[ "$LOGS_ONLY" == 1 ]]; then
  resolve_compose_args
  ssh_run "cd ~/$REMOTE_DIR && docker compose ${COMPOSE_ARGS:+$COMPOSE_ARGS }logs --tail 60 -f"
  exit 0
fi

# --------------------------------------------------------------- kiem tra dau vao
say "Kiểm tra kết nối tới $SSH_HOST"
if ! ssh_run 'docker compose version >/dev/null 2>&1'; then
  echo "Không vào được máy đích, hoặc máy đó chưa có Docker Compose." >&2
  echo "Khoá đang dùng: $SSH_KEY" >&2
  exit 1
fi

# --------------------------------------------------------------- gui ma nguon
say "Gửi mã nguồn"
# Bo cac thu muc sinh ra khi build va tep cau hinh rieng: .env tren may dich do nguoi
# dung tu giu, ghi de len la mat khoa.

# Giai nen vao thu muc tam truoc roi moi hoan doi, tranh xoa sach ma nguon cu neu tar/mang loi.
# Da bo thu muc dub/ vi dich vu thuyet minh dang tat.
tar czf - -C "$HERE" \
  --exclude=node_modules \
  --exclude=target \
  --exclude=.next \
  --exclude=.git \
  --exclude='*.log' \
  --exclude=.env \
  --exclude='*/.env.*' \
  --exclude='*.pem' \
  --exclude='*.key' \
  --exclude=__pycache__ \
  --exclude=ttsenv \
  --exclude=_media \
  backend frontend docs worker docker-compose.yml docker-compose.prod.yml docker-compose.adult.yml Corefile .env.example \
  | ssh_run "bash -s -- '$REMOTE_DIR'" <<'SYNC_EOF'
set -euo pipefail
remote_dir="$HOME/$1"
staging="${remote_dir}/.deploy-staging-$$"
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging"
tar xzf - -C "$staging"
# Xoa cac thu muc cu truoc khi dua ban moi vao de tep da xoa khong song sot.
for d in backend frontend docs worker; do
  if [[ -d "$staging/$d" ]]; then
    rm -rf "${remote_dir:?}/$d"
    mv "$staging/$d" "${remote_dir}/$d"
  fi
done
for f in docker-compose.yml docker-compose.prod.yml docker-compose.adult.yml Corefile .env.example; do
  mv -f "$staging/$f" "${remote_dir}/$f"
done
SYNC_EOF

# Lan dau chay thi chua co .env, tao san mot ban tu mau de compose khong hong.
ssh_run "test -f ~/$REMOTE_DIR/.env || { umask 077; cp ~/$REMOTE_DIR/.env.example ~/$REMOTE_DIR/.env; echo 'Đã tạo .env từ mẫu - nhớ điền khoá ZCloud.'; }"
ssh_run "sed -i 's/\r$//' ~/$REMOTE_DIR/.env"

# --------------------------------------------------------------- dung lai
resolve_compose_args
say "Đảm bảo secret phiên đăng nhập & cấu hình trong .env trên máy đích"
ensure_remote_env "$WITH_ADULT"

if [[ "$BUILD" == 1 ]]; then
  say "Build ảnh và khởi động (mất vài phút lần đầu)"
  ssh_run "cd ~/$REMOTE_DIR && docker compose --env-file .env ${COMPOSE_ARGS:+$COMPOSE_ARGS }up -d --build --force-recreate --remove-orphans"
else
  say "Khởi động lại (không build)"
  ssh_run "cd ~/$REMOTE_DIR && docker compose --env-file .env ${COMPOSE_ARGS:+$COMPOSE_ARGS }up -d --force-recreate --remove-orphans"
fi

# Seed cac tep *.json chua ton tai tu backend/data vao volume /app/data (khong ghi de du lieu dang chay)
ssh_run "bash -s -- '$REMOTE_DIR' '${COMPOSE_ARGS}'" <<'SEED_EOF'
set -euo pipefail
remote_dir="$1"
compose_args="$2"
cd "$HOME/$remote_dir"
if [[ -d backend/data ]]; then
  for f in backend/data/*.json; do
    [[ -f "$f" ]] || continue
    base="$(basename "$f")"
    rc=0
    state="$(docker compose ${compose_args:+$compose_args }exec -T backend sh -c 'if [ -f "$1" ]; then echo EXISTS; else echo MISSING; fi' _ "/app/data/$base" 2>/dev/null)" || rc=$?
    if [[ "$rc" -ne 0 ]]; then
      echo "[CANH BAO] Khong kiem tra duoc /app/data/$base (exit=$rc), bo qua seed de tranh ghi de." >&2
    elif [[ "$state" == "MISSING" ]]; then
      if docker compose ${compose_args:+$compose_args }cp "$f" "backend:/app/data/$base"; then
        docker compose ${compose_args:+$compose_args }exec -u 0 -T backend chown rapphim:rapphim "/app/data/$base" \
          || echo "[CANH BAO] Khong chown duoc /app/data/$base cho rapphim:rapphim" >&2
      else
        echo "[CANH BAO] Khong seed duoc $base vao backend:/app/data/$base" >&2
      fi
    elif [[ "$state" != "EXISTS" ]]; then
      echo "[CANH BAO] Trang thai /app/data/$base khong ro rang, bo qua seed de tranh ghi de." >&2
    fi
  done
fi
SEED_EOF

# --------------------------------------------------------------- kiem tra
say "Chờ dịch vụ sẵn sàng"
ok=0
for _ in $(seq 1 30); do
  sleep 3
  # Backend va web bind loopback tren may dich nen kiem tra qua SSH.
  if ssh_run "curl -fsS --max-time 5 'http://127.0.0.1:${BACKEND_PORT}/actuator/health' >/dev/null 2>&1 && curl -fsS --max-time 5 'http://127.0.0.1:${WEB_PORT}/' >/dev/null 2>&1"; then
    ok=1
    break
  fi
done

ssh_run "cd ~/$REMOTE_DIR && docker compose ${COMPOSE_ARGS:+$COMPOSE_ARGS }ps --format 'table {{.Name}}\t{{.Status}}\t{{.Ports}}'"

if [[ "$ok" == 1 ]]; then
  say "Xong: $WEB_URL"
else
  echo
  echo "Container đã chạy nhưng chưa trả lời trong 90 giây." >&2
  echo "Xem log bằng: ./deploy.sh --logs" >&2
  exit 1
fi
