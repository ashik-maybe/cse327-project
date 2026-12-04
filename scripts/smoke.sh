#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/podman-compose.yml"
DB_NAME="campbridge_smoke"
DB_URL="postgres://campbridge:campbridge@localhost:5432/${DB_NAME}"
SERVER_PID=""
CLEANED_UP=0

SMOKE_PORT="${SMOKE_PORT:-4099}"
SMOKE_LOG="/tmp/campbridge-smoke.log"
SMOKE_JAR="/tmp/campbridge-smoke.jar"

cleanup() {
	local exit_code=$?
	((CLEANED_UP)) && return "$exit_code"
	CLEANED_UP=1
	trap - INT TERM EXIT
	if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
		kill -TERM "$SERVER_PID" 2>/dev/null || true
		wait "$SERVER_PID" 2>/dev/null || true
	fi
	podman compose -f "$COMPOSE_FILE" exec -T db psql -U campbridge -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME};" >/dev/null 2>&1 || true
	if [[ "$exit_code" -ne 0 && -f "$SMOKE_LOG" ]]; then
		echo "smoke: FAILED (exit $exit_code). Last backend log lines ($SMOKE_LOG):" >&2
		tail -n 50 "$SMOKE_LOG" >&2 || true
	else
		rm -f "$SMOKE_JAR" "$SMOKE_LOG"
	fi
	return "$exit_code"
}
trap cleanup INT TERM EXIT

command -v podman >/dev/null 2>&1 || {
	echo "smoke: podman is required" >&2
	exit 1
}
command -v bun >/dev/null 2>&1 || {
	echo "smoke: bun is required" >&2
	exit 1
}
command -v curl >/dev/null 2>&1 || {
	echo "smoke: curl is required" >&2
	exit 1
}
if (echo >"/dev/tcp/127.0.0.1/${SMOKE_PORT}") 2>/dev/null; then
	echo "smoke: port ${SMOKE_PORT} is already in use (set SMOKE_PORT to a free port)" >&2
	exit 1
fi

podman compose -f "$COMPOSE_FILE" up -d db >/dev/null
for _ in {1..30}; do
	podman compose -f "$COMPOSE_FILE" exec -T db pg_isready -U campbridge -d campbridge >/dev/null 2>&1 && break
	sleep 1
done

podman compose -f "$COMPOSE_FILE" exec -T db psql -U campbridge -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME};" >/dev/null
podman compose -f "$COMPOSE_FILE" exec -T db psql -U campbridge -d postgres -c "CREATE DATABASE ${DB_NAME};" >/dev/null

(
	cd "$ROOT_DIR/apps/backend"
	DATABASE_URL="$DB_URL" bun run db:migrate
	SEED_DEMO=1 DATABASE_URL="$DB_URL" bun run db:seed
) >>"$SMOKE_LOG" 2>&1

(
	cd "$ROOT_DIR/apps/backend"
	exec env DATABASE_URL="$DB_URL" NODE_ENV=development PORT="$SMOKE_PORT" \
		AUTH_COOKIE_NAME=campbridge_session CORS_ORIGIN=http://localhost:3000 bun src/index.ts
) >>"$SMOKE_LOG" 2>&1 &
SERVER_PID=$!

for _ in {1..30}; do
	curl -sf "http://localhost:${SMOKE_PORT}/api/health" >/dev/null 2>&1 && break
	sleep 1
done

curl -sf "http://localhost:${SMOKE_PORT}/api/health" >/dev/null || {
	echo "smoke: backend did not become ready within 30s on port ${SMOKE_PORT}" >&2
	exit 1
}
curl -sf "http://localhost:${SMOKE_PORT}/api/ready" >/dev/null
curl -sf -c "$SMOKE_JAR" -X POST "http://localhost:${SMOKE_PORT}/api/auth/login" \
	-H 'content-type: application/json' \
	-d '{"email":"volunteer@campbridge.local","password":"demo1234"}' >/dev/null
curl -sf -b "$SMOKE_JAR" "http://localhost:${SMOKE_PORT}/api/cases" >/dev/null
curl -sf -b "$SMOKE_JAR" "http://localhost:${SMOKE_PORT}/api/cases/export" >/dev/null
curl -sf -b "$SMOKE_JAR" "http://localhost:${SMOKE_PORT}/api/safety" >/dev/null
curl -sf -b "$SMOKE_JAR" -X POST "http://localhost:${SMOKE_PORT}/api/ai/case-intake" \
	-H 'content-type: application/json' -d '{"sampleId":"sample-1"}' >/dev/null

echo "smoke: health, ready, login, cases, export, safety and AI endpoints passed"
