#!/usr/bin/env bash
# Gioi han cong 80/443 tren UFW chi cho phep dai IP chinh thuc cua Cloudflare.
# Mac dinh chi in lenh (dry-run) de tranh tu khoa mat quyen truy cap SSH.
# Cach dung:
#   bash deploy/ufw_cloudflare_only.sh                  # dry-run (mac dinh)
#   sudo bash deploy/ufw_cloudflare_only.sh --apply     # ap dung that
#   SSH_PORT=2222 sudo bash deploy/ufw_cloudflare_only.sh --apply

set -euo pipefail

APPLY=0
SSH_PORT="${SSH_PORT:-22}"
CF_V4_URL="https://www.cloudflare.com/ips-v4"
CF_V6_URL="https://www.cloudflare.com/ips-v6"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --dry-run) APPLY=0; shift ;;
    -h|--help)
      sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Tham so khong hop le: $1" >&2; exit 2 ;;
  esac
done

if [[ ! "$SSH_PORT" =~ ^[0-9]+$ ]] || (( SSH_PORT < 1 || SSH_PORT > 65535 )); then
  echo "SSH_PORT khong hop le: $SSH_PORT (can 1..65535)" >&2
  exit 2
fi

if [[ "$APPLY" == 1 ]]; then
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    echo "Vui long chay voi quyen sudo khi dung --apply." >&2
    exit 1
  fi
  if ! command -v ufw >/dev/null 2>&1; then
    echo "Chua cai dat ufw (sudo apt-get install -y ufw)." >&2
    exit 1
  fi
fi

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

v4_file="$tmp_dir/ips-v4"
v6_file="$tmp_dir/ips-v6"

curl -fsSL --max-time 15 "$CF_V4_URL" -o "$v4_file"
curl -fsSL --max-time 15 "$CF_V6_URL" -o "$v6_file"

# Loc bo dong trong / CR va tach rieng tung tep (ips-v4 co the khong co newline cuoi).
mapfile -t cf_v4_ips < <(tr -d '\r' < "$v4_file" | awk 'NF {print $1}')
mapfile -t cf_v6_ips < <(tr -d '\r' < "$v6_file" | awk 'NF {print $1}')
v4_count="${#cf_v4_ips[@]}"
v6_count="${#cf_v6_ips[@]}"

if (( v4_count == 0 || v6_count == 0 )); then
  echo "Thieu danh sach IPv4 (${v4_count}) hoac IPv6 (${v6_count}) tu Cloudflare. Huy thao tac." >&2
  exit 1
fi

validate_ipv4_cidr() {
  local cidr="$1" ip prefix o
  [[ "$cidr" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/([0-9]{1,2})$ ]] || return 1
  ip="${cidr%/*}"
  prefix="${cidr#*/}"
  (( 10#$prefix <= 32 )) || return 1
  local -a octets=()
  IFS=. read -r -a octets <<< "$ip"
  for o in "${octets[@]}"; do
    (( 10#$o <= 255 )) || return 1
  done
}

validate_ipv6_cidr() {
  local cidr="$1" ip prefix g non_empty=0
  [[ "$cidr" =~ ^[0-9a-fA-F:]+/([0-9]{1,3})$ ]] || return 1
  ip="${cidr%/*}"
  prefix="${cidr#*/}"
  (( 10#$prefix <= 128 )) || return 1
  [[ "$ip" == *:* && "$ip" != *:::* ]] || return 1
  [[ "$ip" =~ ^:[^:] || "$ip" =~ [^:]:$ ]] && return 1
  local dbl="${ip#*::}"
  if [[ "$dbl" != "$ip" && "$dbl" == *::* ]]; then
    return 1
  fi
  local -a groups=()
  IFS=: read -r -a groups <<< "$ip"
  for g in "${groups[@]}"; do
    if [[ -n "$g" ]]; then
      [[ "$g" =~ ^[0-9a-fA-F]{1,4}$ ]] || return 1
      (( non_empty += 1 ))
    fi
  done
  if [[ "$dbl" != "$ip" ]]; then
    (( non_empty <= 7 )) || return 1
  else
    (( non_empty == 8 )) || return 1
  fi
}

for cidr in "${cf_v4_ips[@]}"; do
  if ! validate_ipv4_cidr "$cidr"; then
    echo "CIDR IPv4 khong hop le trong danh sach Cloudflare: $cidr" >&2
    exit 1
  fi
done

for cidr in "${cf_v6_ips[@]}"; do
  if ! validate_ipv6_cidr "$cidr"; then
    echo "CIDR IPv6 khong hop le trong danh sach Cloudflare: $cidr" >&2
    exit 1
  fi
done

cf_ips=("${cf_v4_ips[@]}" "${cf_v6_ips[@]}")

run_or_print() {
  if [[ "$APPLY" == 1 ]]; then
    "$@"
  else
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  fi
}

echo "==> Tim thay ${v4_count} dai IPv4 va ${v6_count} dai IPv6 tu Cloudflare (SSH_PORT=${SSH_PORT})."

if [[ "$APPLY" == 0 ]]; then
  echo "==> Che do DRY-RUN: khong thay doi UFW. Them --apply de ap dung."
fi

# Luon mo SSH truoc moi thay doi khac.
run_or_print ufw allow "${SSH_PORT}/tcp" comment 'ssh'

for cidr in "${cf_ips[@]}"; do
  run_or_print ufw allow from "$cidr" to any port 80,443 proto tcp comment 'cloudflare'
done

if [[ "$APPLY" == 1 ]]; then
  # Chi cho phep bat UFW neu xac nhan rule ALLOW SSH thuc su ton tai.
  # Chi chap nhan profile 'OpenSSH' khi SSH_PORT la cong mac dinh 22.
  ssh_ok=0
  if [[ "$SSH_PORT" == "22" ]]; then
    if ufw status 2>/dev/null | grep -Eq "^(${SSH_PORT}/tcp|OpenSSH)([[:space:]]|\(v6\))+ALLOW"; then
      ssh_ok=1
    elif ufw show added 2>/dev/null | grep -Eq "ufw allow (in )?${SSH_PORT}/tcp([^0-9]|$)|ufw allow (in )?'?OpenSSH'?"; then
      ssh_ok=1
    fi
  else
    if ufw status 2>/dev/null | grep -Eq "^${SSH_PORT}/tcp([[:space:]]|\(v6\))+ALLOW"; then
      ssh_ok=1
    elif ufw show added 2>/dev/null | grep -Eq "ufw allow (in )?${SSH_PORT}/tcp([^0-9]|$)"; then
      ssh_ok=1
    fi
  fi

  if [[ "$ssh_ok" != 1 ]]; then
    echo "Khong xac nhan duoc rule ALLOW cho SSH port ${SSH_PORT}. Khong tu bat UFW de tranh mat ket noi!" >&2
    exit 1
  fi

  if ufw status | head -n1 | grep -q "Status: inactive"; then
    echo "UFW dang tat. Xac nhan lai rule SSH truoc khi bat thu cong:"
    echo "  sudo ufw show added"
    echo "  sudo ufw default deny incoming && sudo ufw default allow outgoing && sudo ufw enable"
  else
    echo "Da cap nhat rule Cloudflare thanh cong."
  fi
  echo "Luu y: kiem tra 'sudo ufw status numbered' va xoa cac rule ALLOW 80/443 Anywhere cu (neu co) sau khi da xac minh traffic qua Cloudflare."
else
  echo "[dry-run] Sau khi xac nhan co rule ALLOW cho SSH port ${SSH_PORT}, chay thu cong neu UFW dang tat:"
  echo "  sudo ufw default deny incoming && sudo ufw default allow outgoing && sudo ufw enable"
fi
