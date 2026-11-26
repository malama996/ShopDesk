#!/bin/sh
# Container entrypoint: bring the database schema up to date, then serve the app.
#
# Alembic is the only source of truth for the schema, so a deploy can never boot against a
# stale database. If Migrations cannot be applied the container exits and the deploy fails
# instead of serving errors against a half-migrated shop.
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  attempt=1
  while ! alembic upgrade head; do
    if [ "$attempt" -ge 5 ]; then
      echo "alembic upgrade head failed $attempt times; refusing to start." >&2
      exit 1
    fi
    echo "alembic upgrade head failed (attempt $attempt/5); retrying in 5s" >&2
    attempt=$((attempt + 1))
    sleep 5
  done
fi

exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8000}" \
  --proxy-headers \
  --forwarded-allow-ips='*' \
  --no-server-header
