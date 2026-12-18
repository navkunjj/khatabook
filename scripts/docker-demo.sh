#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${PUBLIC_DEMO_MODE:-}" != "1" ]]; then
  printf '%s\n' 'The demo container requires PUBLIC_DEMO_MODE=1. Do not use it for real shop data.' >&2
  exit 78
fi

# Never allow a real store database or AI/memory keys in the public demo.
export MONGODB_URI='mongodb://127.0.0.1:27017/khatabook_demo'
unset GENIFFY_API_KEY ORDER_PARSER_API_KEY
if [[ "${DEMO_TELEGRAM_WEBHOOK_ENABLED:-}" != "1" ]]; then
  unset TELEGRAM_BOT_TOKEN
fi

data_dir='/tmp/khatabook-demo-db'
mkdir -p "$data_dir"

mongo_pid=''
app_pid=''
cleanup() {
  if [[ -n "$app_pid" ]]; then
    kill -TERM "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if [[ -n "$mongo_pid" ]]; then
    kill -TERM "$mongo_pid" 2>/dev/null || true
    wait "$mongo_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

mongod --bind_ip 127.0.0.1 --port 27017 --dbpath "$data_dir" \
  --wiredTigerCacheSizeGB 0.25 --setParameter diagnosticDataCollectionEnabled=false --quiet &
mongo_pid=$!
ready=0
for attempt in {1..45}; do
  if ! kill -0 "$mongo_pid" 2>/dev/null; then
    printf '%s\n' 'The demo MongoDB process stopped during startup.' >&2
    exit 1
  fi
  if (exec 3<>/dev/tcp/127.0.0.1/27017) 2>/dev/null; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" != '1' ]]; then
  printf '%s\n' 'The demo MongoDB process did not become ready.' >&2
  exit 1
fi

node --max-old-space-size=96 --use-system-ca /app/scripts/start.js &
app_pid=$!

# A failed app/DB should stop the container instead of leaving the other alive.
wait -n "$mongo_pid" "$app_pid"
