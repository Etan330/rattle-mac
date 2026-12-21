#!/usr/bin/env bash
set -euo pipefail

# Explicit opt-in end-to-end smoke test from macOS to a REAL x86-64 Linux (AVX2) host.
# Never run automatically in CI without a real remote host.
#
# Usage:
#   RATTLE_MAC_E2E_HOST=user@your-x86-linux npm run build && bash tests/e2e/remote-smoke.sh

HOST="${RATTLE_MAC_E2E_HOST:-}"
REMOTE_DIR="${RATTLE_MAC_E2E_REMOTE_DIR:-/tmp/rattle-mac-e2e-smoke}"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="$ROOT_DIR/bin/rattle-mac.js"

if [[ -z "$HOST" ]]; then
  echo "[skip] Set RATTLE_MAC_E2E_HOST=user@x86-linux to run real remote E2E verification."
  exit 0
fi

TMP_PROJ="$(mktemp -d "${TMPDIR:-/tmp}/rattle-mac-e2e-XXXXXX")"
cleanup() {
  node "$CLI" down --cwd "$TMP_PROJ" >/dev/null 2>&1 || true
  rm -rf "$TMP_PROJ"
}
trap cleanup EXIT

echo "[e2e] Initializing temp AnTT project at $TMP_PROJ..."
node "$CLI" init --cwd "$TMP_PROJ" --engine ssh --host "$HOST" --remote-dir "$REMOTE_DIR" --scaffold antt

# Plant fake secret files to confirm privacy boundaries on real rsync over SSH.
printf 'SECRET_TOKEN=must-never-sync\n' > "$TMP_PROJ/.env"
printf 'FAKE_KEY\n' > "$TMP_PROJ/test.pem"

echo "[e2e] Checking remote host readiness..."
node "$CLI" doctor --cwd "$TMP_PROJ"

echo "[e2e] Running dry-run safety preview..."
node "$CLI" check --cwd "$TMP_PROJ" --dry-run --json

echo "[e2e] Running remote check & prove..."
node "$CLI" up --cwd "$TMP_PROJ"
node "$CLI" check --cwd "$TMP_PROJ"
node "$CLI" prove --cwd "$TMP_PROJ"

echo "[e2e] Verifying fake .env and test.pem did NOT land on remote..."
ssh -o BatchMode=yes "$HOST" "test ! -e '$REMOTE_DIR/.env' && test ! -e '$REMOTE_DIR/test.pem'"

echo "[e2e] Passed real remote E2E smoke test on $HOST."
