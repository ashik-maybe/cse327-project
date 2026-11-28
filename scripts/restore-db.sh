#!/usr/bin/env bash
set -euo pipefail

# Restore a CampBridge Postgres SQL backup.
# Usage: ./scripts/restore-db.sh <backup-file>
# WARNING: this overwrites data in the target database.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

IN="${1:?Usage: ./scripts/restore-db.sh <backup-file>}"
if [ ! -f "$IN" ]; then
  echo "Backup file not found: $IN" >&2
  exit 1
fi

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

echo "Restoring $IN ..."
if [ ${#compose_cmd[@]} -gt 0 ]; then
  "${compose_cmd[@]}" exec -T db psql -U "${POSTGRES_USER:-campbridge}" -d "${POSTGRES_DB:-campbridge}" < "$IN"
else
  : "${DATABASE_URL:?DATABASE_URL is required when compose is unavailable}"
  psql "$DATABASE_URL" < "$IN"
fi

echo "Restore completed."
