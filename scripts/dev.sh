#!/usr/bin/env bash
#
# dev.sh — launch the billing app's local development server on Linux/macOS.
#
# The bash twin of scripts/dev.ps1, with the same steps in the same order:
#   1. installs dependencies (root + web/) when they are missing
#   2. makes sure .dev.vars exists — JWT_SECRET is required by the Worker, so a
#      dev secret is generated from .dev.vars.example when the file is absent
#   3. applies any pending local D1 migrations
#   4. builds the SPA into web/build when it is missing (the Worker serves it)
#   5. starts `wrangler dev`
#   6. polls the URL until it answers 200, then prints where to go
#
# Usage:
#   bash scripts/dev.sh                 # foreground on :8787, Ctrl+C stops it
#   bash scripts/dev.sh --background    # detached, logs to .wrangler/dev-server.log
#   bash scripts/dev.sh --port 8788 --skip-migrate
#   bash scripts/dev.sh --ip 127.0.0.1  # loopback only (no LAN)
#
# Pure bash + Node, no PowerShell, no curl: the readiness poll uses Node's
# fetch, so only Node 20+ and npm are needed.

set -euo pipefail

PORT=8787
IP=0.0.0.0
BACKGROUND=0
SKIP_MIGRATE=0
TIMEOUT=90

usage() {
  sed -n '3,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port|-p) PORT="${2:?--port needs a value}"; shift 2 ;;
    --port=*) PORT="${1#*=}"; shift ;;
    --ip) IP="${2:?--ip needs a value}"; shift 2 ;;
    --ip=*) IP="${1#*=}"; shift ;;
    --background|-b) BACKGROUND=1; shift ;;
    --skip-migrate) SKIP_MIGRATE=1; shift ;;
    --timeout) TIMEOUT="${2:?--timeout needs a value}"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

step() { printf '\033[32m==> %s\033[0m\n' "$1"; }
note() { printf '    %s\n' "$1"; }
warn() { printf '\033[33m!!  %s\033[0m\n' "$1"; }

# --- 1. dependencies --------------------------------------------------------
if [ ! -d node_modules ]; then
  step 'Installing root dependencies...'
  npm install --legacy-peer-deps --no-audit --no-fund
fi
if [ ! -d web/node_modules ]; then
  step 'Installing web dependencies...'
  npm install --prefix web --no-audit --no-fund
fi

# --- 2. dev secret ----------------------------------------------------------
if [ ! -f .dev.vars ]; then
  warn '.dev.vars not found - generating a local one from .dev.vars.example'
  SECRET="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')"
  printf 'JWT_SECRET=%s\n' "$SECRET" > .dev.vars
  chmod 600 .dev.vars
  note '.dev.vars is gitignored - never commit it.'
fi

# --- 3. local database ------------------------------------------------------
if [ "$SKIP_MIGRATE" = 0 ]; then
  step 'Applying local D1 migrations...'
  npm run db:migrate:local
fi

# --- 4. SPA bundle (the Worker serves ./web/build) --------------------------
if [ ! -f web/build/index.html ]; then
  warn 'web/build is missing - building the SPA (source changes need a rebuild)'
  npm run build:all
fi

# --- 5. the server ----------------------------------------------------------
URL="http://127.0.0.1:${PORT}/"
LOG="$ROOT/.wrangler/dev-server.log"
mkdir -p "$ROOT/.wrangler"

# LAN address other machines should use (only meaningful when bound to 0.0.0.0).
lan_ip() {
  [ "$IP" = '0.0.0.0' ] || return 0
  if command -v hostname >/dev/null 2>&1; then
    hostname -I 2>/dev/null | awk '{print $1; exit}' || true
  fi
}

# `npm run dev` already carries `--ip 0.0.0.0`; appending another --ip makes
# wrangler refuse ("expects a single value"), so call wrangler directly here.
step "Starting wrangler dev on port ${PORT} ..."
if [ "$BACKGROUND" = 1 ]; then
  nohup npx wrangler dev --ip "$IP" --port "$PORT" >"$LOG" 2>&1 &
  SERVER_PID=$!
  echo "$SERVER_PID" > "$ROOT/.wrangler/dev-server.pid"
else
  npx wrangler dev --ip "$IP" --port "$PORT" >"$LOG" 2>&1 &
  SERVER_PID=$!
  # Ctrl+C / a closing terminal must not leave wrangler behind.
  trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT INT TERM
fi

# --- 6. readiness -----------------------------------------------------------
ready=0
elapsed=0
while [ "$elapsed" -lt "$TIMEOUT" ]; do
  if node -e 'fetch(process.argv[1]).then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))' "$URL"; then
    ready=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  sleep 1
  elapsed=$((elapsed + 1))
done

if [ "$ready" = 1 ]; then
  step "Local server ready - ${URL}"
  note "App       : ${URL}"
  note "First run : the app asks you to create the owner account"
  note "Dev DB    : .wrangler/state (local D1), migrations applied"
  LAN="$(lan_ip)"
  if [ -n "${LAN:-}" ]; then
    note "LAN       : http://${LAN}:${PORT}/   (other machines on the same network)"
  fi
  if [ "$BACKGROUND" = 1 ]; then
    note "Logs      : .wrangler/dev-server.log"
    note "Stop it   : kill \$(cat .wrangler/dev-server.pid)"
  else
    note "Stop it   : Ctrl+C"
    wait "$SERVER_PID"
  fi
else
  warn "No answer on ${URL} within ${TIMEOUT}s - last lines of ${LOG}:"
  tail -n 25 "$LOG" || true
  exit 1
fi
