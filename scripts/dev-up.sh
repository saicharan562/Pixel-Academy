#!/usr/bin/env bash
# Bring the full local dev stack up, idempotently:
#   colima (Docker runtime) → infra containers (Postgres/Redis/MinIO/Mailpit)
#   → backend API (:4000) → web (:5173)
# Safe to re-run: skips anything already up. Ctrl-C stops the dev servers
# (infra + colima keep running so the next start is fast).
set -euo pipefail
cd "$(dirname "$0")/.."

echo "▸ Docker runtime (colima)…"
if ! docker info >/dev/null 2>&1; then
  colima start
fi

echo "▸ Infra containers…"
npm run infra:up >/dev/null

echo "▸ Waiting for Postgres…"
for _ in $(seq 1 30); do
  [ "$(docker inspect --format '{{.State.Health.Status}}' pixel_postgres 2>/dev/null)" = "healthy" ] && break
  sleep 2
done

echo "▸ Applying migrations…"
npm run db:deploy -w @pixel/backend >/dev/null

echo "▸ Starting backend (:4000) + web (:5173)… (Ctrl-C to stop both)"
trap 'kill 0' INT TERM
npm run dev:backend &
npm run dev:web &
wait
