#!/usr/bin/env bash
# Runs Bombadil against the dashboard with a throwaway control API.
#
# The API uses a temp data directory and fake Credentials, so random UI
# actions can write settings or trigger routed calls without touching a real
# Provider. The dashboard is served by `next dev` on 3000.
set -uo pipefail
cd "$(dirname "$0")/.."

TIME_LIMIT=${BOMBADIL_TIME_LIMIT:-10m}
API_PORT=${BOMBADIL_API_PORT:-3401}
UI_PORT=${BOMBADIL_UI_PORT:-3000}
WORK=$(mktemp -d)
API_PID=""
UI_PID=""

cleanup() {
  # next dev spawns next-server as a child: kill the whole subtree.
  [ -n "$API_PID" ] && pkill -P "$API_PID" 2>/dev/null; [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null
  [ -n "$UI_PID" ] && pkill -P "$UI_PID" 2>/dev/null; [ -n "$UI_PID" ] && kill "$UI_PID" 2>/dev/null
  rm -rf "$WORK"
}
trap cleanup EXIT

wait_for() {
  local url=$1 name=$2
  for _ in $(seq 1 120); do
    if curl -sf "$url" > /dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "$name did not answer $url" >&2
  return 1
}

# Fake Credentials: every field is a plausible-looking, non-working value.
cat > "$WORK/credentials.json" <<'EOF'
{
  "__version": 2,
  "cloudflare": {
    "default": {
      "notifications": { "cloudflareApiToken": "fake-token", "cloudflareAccountId": "fake-account" },
      "database": { "cloudflareApiToken": "fake-token", "cloudflareAccountId": "fake-account" }
    }
  },
  "resend": {
    "default": {
      "notifications": { "resendApiKey": "re_fake", "resendFrom": "qa@example.com", "resendTo": "qa@example.com" }
    }
  }
}
EOF

(
  cd ../api
  PORT=$API_PORT \
  CONTROL_DATA_DIR="$WORK/data" \
  CONTROL_CREDENTIALS_FILE="$WORK/credentials.json" \
  CONTROL_UI_ORIGIN="http://127.0.0.1:$UI_PORT,http://localhost:$UI_PORT" \
  CONTROL_QUOTAS='{"cloudflare":{"notifications":{"limit":100},"database":{"limit":100}},"resend":{"notifications":{"limit":100}}}' \
  bun src/main.ts > "$WORK/api.log" 2>&1
) &
API_PID=$!

NEXT_PUBLIC_CONTROL_API_URL="http://127.0.0.1:$API_PORT" bunx next dev -p "$UI_PORT" > "$WORK/ui.log" 2>&1 &
UI_PID=$!

wait_for "http://127.0.0.1:$API_PORT/health" "control API" || exit 1
wait_for "http://127.0.0.1:$UI_PORT" "dashboard" || exit 1

bunx bombadil browser test "http://127.0.0.1:$UI_PORT" bombadil/spec.ts \
  --headless \
  --time-limit="$TIME_LIMIT" \
  --exit-on-violation
