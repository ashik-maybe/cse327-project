#!/usr/bin/env bash
set -euo pipefail

# Backup CampBridge Postgres data.
# Usage: ./scripts/backup-db.sh [output-file]
# Requires a running db service (podman-compose/docker compose) or a local pg_dump.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

OUT="${1:-backups/campbridge-$(date -u +%Y%m%dT%H%M%SZ).sql}"
mkdir -p "$(dirname "$OUT")"

compose_cmd=()
compose_file=()
if [ -f "podman-compose.yml" ]; then
  compose_file=(-f podman-compose.yml)
elif [ -f "docker-compose.yml" ]; then
  compose_file=(-f docker-compose.yml)
fi
if command -v podman-compose >/dev/null 2>&1; then
  compose_cmd=(podman-compose "${compose_file[@]}")
elif command -v podman >/dev/null 2>&1 && podman compose version >/dev/null 2>&1; then
  compose_cmd=(podman compose "${compose_file[@]}")
elif command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  compose_cmd=(docker compose "${compose_file[@]}")
fi

if [ ${#compose_cmd[@]} -gt 0 ]; then
  echo "Using ${compose_cmd[*]} exec db pg_dump..."
  "${compose_cmd[@]}" exec -T db pg_dump -U "${POSTGRES_USER:-campbridge}" -d "${POSTGRES_DB:-campbridge}" --no-owner --no-privileges > "$OUT"
else
  : "${DATABASE_URL:?DATABASE_URL is required when compose is unavailable}"
  echo "Using pg_dump from DATABASE_URL..."
  pg_dump "$DATABASE_URL" --no-owner --no-privileges > "$OUT"
fi

echo "Backup written to $OUT"
