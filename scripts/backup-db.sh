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

# Write to a temp file in the target directory and rename atomically on
# success, so a failed/interrupted dump never leaves a plausible-looking
# partial backup at $OUT.
TMP_OUT="$(mktemp "$(dirname "$OUT")/.campbridge-backup.XXXXXX")"
cleanup_tmp() {
	if [ -n "${TMP_OUT:-}" ]; then
		rm -f "$TMP_OUT"
	fi
}
trap cleanup_tmp EXIT

if [ ${#compose_cmd[@]} -gt 0 ]; then
	echo "Using ${compose_cmd[*]} exec db pg_dump..."
	"${compose_cmd[@]}" exec -T db pg_dump -U "${POSTGRES_USER:-campbridge}" -d "${POSTGRES_DB:-campbridge}" --no-owner --no-privileges >"$TMP_OUT"
else
	: "${DATABASE_URL:?DATABASE_URL is required when compose is unavailable}"
	command -v pg_dump >/dev/null 2>&1 || {
		echo "pg_dump not found; install postgresql-client or run via compose." >&2
		exit 1
	}
	echo "Using pg_dump from DATABASE_URL..."
	pg_dump "$DATABASE_URL" --no-owner --no-privileges >"$TMP_OUT"
fi

if [ ! -s "$TMP_OUT" ]; then
	echo "Backup failed: dump is empty." >&2
	exit 1
fi
if ! grep -q "PostgreSQL database dump complete" "$TMP_OUT"; then
	echo "Backup failed: dump is incomplete (missing completion footer)." >&2
	exit 1
fi

mv "$TMP_OUT" "$OUT"
TMP_OUT=""
trap - EXIT

echo "Backup written to $OUT ($(wc -c <"$OUT") bytes)"
