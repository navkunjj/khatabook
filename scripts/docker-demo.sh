#!/usr/bin/env bash
set -Eeuo pipefail

# Use the externally configured Atlas database without starting or replacing it
# with the disposable in-container database.
if [[ "${PUBLIC_DEMO_MODE:-}" == "1" && "${MONGODB_URI:-}" == mongodb+srv://* ]]; then
  unset GENIFFY_API_KEY ORDER_PARSER_API_KEY
  exec node --max-old-space-size=96 --use-system-ca /app/scripts/start.js
fi

if [[ "${KHATABOOK_PRODUCTION_MODE:-}" == "1" ]]; then
  if [[ "${PUBLIC_DEMO_MODE:-}" == "1" ]]; then
    printf '%s\n' 'Private shop and public sample modes cannot be enabled together.' >&2
    exit 78
  fi
  # Never accept real customer records on ephemeral storage. Railway creates
  # the mount at runtime, not at build time.
  if [[ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != '/data/khatabook' ]] ||
      ! awk '$5 == "/data/khatabook" { mounted = 1 } END { exit !mounted }' /proc/self/mountinfo; then
    printf '%s\n' 'The private shop requires a Railway volume mounted at /data/khatabook.' >&2
    exit 78
  fi
  export MONGODB_URI='mongodb://127.0.0.1:27017/khatabook_shop'
  data_dir='/data/khatabook/mongo'
else
  if [[ "${PUBLIC_DEMO_MODE:-}" != "1" ]]; then
    printf '%s\n' 'Explicit public sample or private shop mode is required.' >&2
    exit 78
  fi
  # Keep the public sample database separate and disposable.
  export MONGODB_URI='mongodb://127.0.0.1:27017/khatabook_demo'
  data_dir='/tmp/khatabook-demo-db'
  if [[ "${DEMO_TELEGRAM_WEBHOOK_ENABLED:-}" != "1" ]]; then
    unset TELEGRAM_BOT_TOKEN
  fi
fi
# Do not send customer data to external memory or LLM providers from hosting.
unset GENIFFY_API_KEY ORDER_PARSER_API_KEY

# The Railway mount starts root-owned. Limit ownership changes to our exact
# database subdirectory; re-exec as mongodb so both children are unprivileged.
if [[ "$(id -u)" == '0' ]]; then
  install -d -m 0700 -o mongodb -g mongodb "$data_dir"
  exec gosu mongodb /bin/bash "$0" "$@"
fi
mkdir -p "$data_dir"
if [[ ! -w "$data_dir" ]]; then
  printf '%s\n' 'Khatabook database directory is not writable.' >&2
  exit 78
fi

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
