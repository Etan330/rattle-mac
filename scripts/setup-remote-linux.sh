#!/usr/bin/env bash
set -euo pipefail

# Idempotent setup script for an x86-64 Linux (AVX2) SSH host used with RattleMac.
# Usage:
#   bash scripts/setup-remote-linux.sh [--with-rattle-bootstrap] [--idle-minutes 15]

WITH_RATTLE_BOOTSTRAP=0
IDLE_MINUTES=15
INSTALL_DIR="${RATTLE_DIR:-/opt/rattle}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --with-rattle-bootstrap)
      WITH_RATTLE_BOOTSTRAP=1
      shift
      ;;
    --idle-minutes)
      IDLE_MINUTES="$2"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

ARCH="$(uname -m)"
if [[ "$ARCH" != "x86_64" ]]; then
  echo "[error] Rattle requires x86_64 Linux (detected: $ARCH)." >&2
  exit 2
fi

if ! grep -qw avx2 /proc/cpuinfo; then
  echo "[error] CPU does not expose AVX2 in /proc/cpuinfo. Rattle requires AVX2." >&2
  exit 2
fi

MEM_KIB="$(awk '/MemTotal:/ {print $2}' /proc/meminfo)"
MEM_GIB="$((MEM_KIB / 1024 / 1024))"
echo "[check] Arch=$ARCH AVX2=ok RAM=${MEM_GIB}GiB"

if [[ "$WITH_RATTLE_BOOTSTRAP" -eq 1 && "$MEM_GIB" -lt 30 ]]; then
  echo "[warn]  Upstream Rattle full bootstrap recommends >= 32 GiB RAM (detected ${MEM_GIB} GiB)." >&2
fi

if command -v apt-get >/dev/null 2>&1; then
  SUDO=""
  if [[ "$(id -u)" -ne 0 ]]; then SUDO="sudo"; fi
  $SUDO apt-get update -y
  $SUDO apt-get install -y --no-install-recommends \
    bash ca-certificates curl gcc g++ git libc6-dev make pkg-config python3 rsync xz-utils
fi

if ! command -v bazel >/dev/null 2>&1; then
  echo "[setup] Installing Bazelisk as /usr/local/bin/bazel..."
  SUDO=""
  if [[ "$(id -u)" -ne 0 ]]; then SUDO="sudo"; fi
  curl -fsSL "https://github.com/bazelbuild/bazelisk/releases/download/v1.25.0/bazelisk-linux-amd64" \
    -o /tmp/bazelisk
  $SUDO install -m 0755 /tmp/bazelisk /usr/local/bin/bazel
  rm -f /tmp/bazelisk
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "[setup] Installing Rust via rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

if [[ ! -d "$INSTALL_DIR/.git" ]]; then
  echo "[setup] Cloning anthropics/rattle into $INSTALL_DIR..."
  SUDO=""
  if [[ "$(id -u)" -ne 0 && ! -w "$(dirname "$INSTALL_DIR")" ]]; then SUDO="sudo"; fi
  $SUDO mkdir -p "$(dirname "$INSTALL_DIR")"
  $SUDO git clone --depth 1 https://github.com/anthropics/rattle.git "$INSTALL_DIR"
  if [[ -n "$SUDO" ]]; then $SUDO chown -R "$(id -u):$(id -g)" "$INSTALL_DIR"; fi
else
  echo "[setup] Found existing repository at $INSTALL_DIR"
fi

if ! command -v antt >/dev/null 2>&1; then
  echo "[setup] Building AnTT proof checker (approx. 15 min, ~9 GiB RAM)..."
  (cd "$INSTALL_DIR/antt" && cargo build --release -p antt -p antt-core)
  SUDO=""
  if [[ "$(id -u)" -ne 0 ]]; then SUDO="sudo"; fi
  $SUDO ln -sf "$INSTALL_DIR/antt/target/release/antt" /usr/local/bin/antt
  $SUDO ln -sf "$INSTALL_DIR/antt/target/release/antt-core" /usr/local/bin/antt-core
fi

if [[ "$WITH_RATTLE_BOOTSTRAP" -eq 1 && ! -x "$INSTALL_DIR/rattle/build/rattle" ]]; then
  echo "[setup] Bootstrapping full Rattle compiler (upstream estimate: 4-6h on 12 cores / 32 GiB RAM)..."
  (cd "$INSTALL_DIR/antt" && rustup target add x86_64-unknown-linux-musl)
  (cd "$INSTALL_DIR/rattle" && ./bootstrap.sh)
  SUDO=""
  if [[ "$(id -u)" -ne 0 ]]; then SUDO="sudo"; fi
  $SUDO ln -sf "$INSTALL_DIR/rattle/build/rattle" /usr/local/bin/rattle
fi

if [[ "$IDLE_MINUTES" -gt 0 && "$(id -u)" -eq 0 && -f "$(dirname "$0")/idle-watchdog.sh" ]]; then
  install -m 0755 "$(dirname "$0")/idle-watchdog.sh" /usr/local/bin/rattlemac-idle-watchdog.sh
  cat >/etc/cron.d/rattlemac-idle-watchdog <<EOF
* * * * * root IDLE_MINUTES=${IDLE_MINUTES} /usr/local/bin/rattlemac-idle-watchdog.sh
EOF
  echo "[setup] Installed idle auto-shutdown watchdog (${IDLE_MINUTES}m)."
fi

echo "[done]  Remote Linux host ready for RattleMac."
