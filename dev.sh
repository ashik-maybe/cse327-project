#!/usr/bin/env bash

set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$ROOT_DIR/podman-compose.yml"
BACKEND_PID=""
FRONTEND_PID=""
LLAMA_PID=""
WHISPER_PID=""
CLEANED_UP=0

usage() {
	cat <<'EOF'
Usage: ./dev.sh [--local-ai]

Starts PostgreSQL, applies migrations and seed, and runs the backend and frontend.

Options:
  --local-ai  Also start local llama.cpp (127.0.0.1:8080) and Whisper (127.0.0.1:8081),
              and stop both on exit. Requires mise and downloaded models.
  -h, --help  Show this help.

All services started by this script (PostgreSQL, backend, frontend, and local AI
when requested) are stopped on exit.
EOF
}

die() {
	printf 'dev.sh: %s\n' "$*" >&2
	exit 1
}

stop_process() {
	local pid="$1"
	[[ -n "$pid" ]] || return 0
	if kill -0 "$pid" 2>/dev/null; then
		kill -TERM "$pid" 2>/dev/null || true
		for _ in {1..50}; do
			kill -0 "$pid" 2>/dev/null || break
			sleep 0.1
		done
		kill -KILL "$pid" 2>/dev/null || true
	fi
	wait "$pid" 2>/dev/null || true
}

cleanup() {
	local exit_code=$?
	((CLEANED_UP)) && return "$exit_code"
	CLEANED_UP=1

	trap - INT TERM EXIT
	printf '\nStopping CampBridge...\n'

	stop_process "$FRONTEND_PID"
	stop_process "$BACKEND_PID"
	stop_process "$WHISPER_PID"
	stop_process "$LLAMA_PID"

	podman compose -f "$COMPOSE_FILE" down || true
	printf 'CampBridge stopped. Database stopped (volume preserved).\n'

	return "$exit_code"
}

http_ok() {
	local url="$1"
	local hostport="$2"
	if command -v curl >/dev/null 2>&1; then
		curl -fsS -m 2 "$url" >/dev/null 2>&1
	else
		(exec 3<>"/dev/tcp/${hostport}") 2>/dev/null
	fi
}

port_in_use() {
	(echo >"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

# Waits for an HTTP endpoint while checking that any tracked child processes
# are still alive. Returns non-zero on timeout or early child exit.
wait_http() {
	local url="$1"
	local hostport="$2"
	local timeout="$3"
	shift 3
	local i pid

	for ((i = 0; i < timeout; i++)); do
		if http_ok "$url" "$hostport"; then
			return 0
		fi
		for pid in "$@"; do
			if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
				return 1
			fi
		done
		sleep 1
	done
	return 1
}

has_cloud_ai_config() {
	[[ (-n "${AI_BASE_URL:-}" || -n "${GEMINI_API_KEY:-}") &&
		(-n "${AI_API_KEY:-}" || -n "${GEMINI_API_KEY:-}") &&
		(-n "${AI_MODEL:-}" || -n "${GEMINI_MODEL:-}") ]]
}

start_local_ai() {
	local llama_bin whisper_bin llama_log whisper_log

	llama_bin="$(mise exec -- bash -c 'command -v llama-server')"
	whisper_bin="$(mise exec -- bash -c 'command -v whisper-server')"
	[[ -n "$llama_bin" && -x "$llama_bin" ]] || die "llama-server not found via mise. Run: mise install"
	[[ -n "$whisper_bin" && -x "$whisper_bin" ]] || die "whisper-server not found via mise. Run: mise install"

	llama_log="${TMPDIR:-/tmp}/campbridge-dev-llama.log"
	whisper_log="${TMPDIR:-/tmp}/campbridge-dev-whisper.log"

	if port_in_use 8080; then
		die "Port 8080 is already in use. Stop the other service or free the port, then retry."
	fi
	printf 'Starting llama-server at http://127.0.0.1:8080 (log: %s)...\n' "$llama_log"
	"$llama_bin" -m "$LLAMA_MODEL" --host 127.0.0.1 --port 8080 -c 4096 -t 4 --alias campbridge-local >"$llama_log" 2>&1 &
	LLAMA_PID=$!
	if ! wait_http "http://127.0.0.1:8080/health" "127.0.0.1/8080" 60 "$LLAMA_PID"; then
		die "llama-server did not become ready. See $llama_log"
	fi

	if port_in_use 8081; then
		die "Port 8081 is already in use. Stop the other service or free the port, then retry."
	fi
	printf 'Starting whisper-server at http://127.0.0.1:8081 (log: %s)...\n' "$whisper_log"
	"$whisper_bin" --model "$WHISPER_MODEL" --host 127.0.0.1 --port 8081 -l bn -t 4 >"$whisper_log" 2>&1 &
	WHISPER_PID=$!
	if ! wait_http "http://127.0.0.1:8081/" "127.0.0.1/8081" 60 "$WHISPER_PID"; then
		die "whisper-server did not become ready. See $whisper_log"
	fi

	# Host-run backend reaches local services over loopback. Override
	# container-oriented host.containers.internal values from .env.
	export AI_LOCAL_BASE_URL="http://127.0.0.1:8080/v1"
	export AI_LOCAL_MODEL="campbridge-local"
	export AI_LOCAL_TIMEOUT_MS="${AI_LOCAL_TIMEOUT_MS:-120000}"
	export WHISPER_BASE_URL="http://127.0.0.1:8081"

	# Promote local llama to primary only when no cloud tier is configured.
	if ! has_cloud_ai_config; then
		export AI_BASE_URL="http://127.0.0.1:8080/v1"
		export AI_API_KEY="local"
		export AI_MODEL="campbridge-local"
		export AI_TIMEOUT_MS="${AI_TIMEOUT_MS:-120000}"
	fi

	if [[ "${AI_PROVIDER:-auto}" == "fallback" ]]; then
		printf 'Warning: AI_PROVIDER=fallback disables the configured AI tiers in the backend.\n' >&2
	fi
}

LOCAL_AI=0
for arg in "$@"; do
	case "$arg" in
	--local-ai) LOCAL_AI=1 ;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		printf 'dev.sh: unknown option: %s\n\n' "$arg" >&2
		usage >&2
		exit 2
		;;
	esac
done

trap cleanup INT TERM EXIT

command -v podman >/dev/null 2>&1 || die "Podman is required."
command -v bun >/dev/null 2>&1 || die "Bun is required."
[[ -f "$COMPOSE_FILE" ]] || die "Missing $COMPOSE_FILE."

cd "$ROOT_DIR"

if ((LOCAL_AI)); then
	command -v mise >/dev/null 2>&1 || die "mise is required for --local-ai. Install mise, then run: mise install"
	LLAMA_MODEL="$HOME/.cache/campbridge-ai/qwen2.5-1.5b-instruct-q4_k_m.gguf"
	WHISPER_MODEL="$HOME/.cache/campbridge-ai/ggml-model-q4_0.bin"
	if [[ ! -f "$LLAMA_MODEL" || ! -f "$WHISPER_MODEL" ]]; then
		die "Local AI models are missing. Run: mise install && mise run download-llama-model && mise run download-whisper-model"
	fi
fi

if [[ -f .env ]]; then
	# Parse KEY=VALUE lines instead of sourcing: .env content is data,
	# never shell code to execute.
	while IFS='=' read -r key value || [[ -n "${key:-}" ]]; do
		[[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
		value="${value%$'\r'}"
		value="${value%\"}"
		value="${value#\"}"
		value="${value%\'}"
		value="${value#\'}"
		export "$key=$value"
	done <.env
else
	printf 'Note: no .env file found; using built-in development defaults (cp .env.example .env to configure).\n' >&2
fi

for port in 3000 4000; do
	if port_in_use "$port"; then
		die "Port ${port} is already in use. Stop the other process or free the port, then retry."
	fi
done

export NODE_ENV="${NODE_ENV:-development}"
export PORT="${PORT:-4000}"
export DATABASE_URL="${DATABASE_URL:-postgres://campbridge:campbridge@localhost:5432/campbridge}"
export CORS_ORIGIN="${CORS_ORIGIN:-http://localhost:3000}"
export SESSION_SECRET="${SESSION_SECRET:-campbridge-development-secret}"
export AUTH_COOKIE_NAME="${AUTH_COOKIE_NAME:-campbridge_session}"
export NEXT_PUBLIC_API_BASE_URL="${NEXT_PUBLIC_API_BASE_URL:-/api}"
export NEXT_PUBLIC_DEMO_LOGIN="${NEXT_PUBLIC_DEMO_LOGIN:-true}"
export SEED_DEMO="${SEED_DEMO:-1}"

if ((LOCAL_AI)); then
	start_local_ai
fi

printf 'Starting PostgreSQL...\n'
podman compose -f "$COMPOSE_FILE" up -d db

printf 'Waiting for PostgreSQL...\n'
for _ in {1..30}; do
	if podman compose -f "$COMPOSE_FILE" exec -T db pg_isready -U campbridge -d campbridge >/dev/null 2>&1; then
		break
	fi
	sleep 1
done

podman compose -f "$COMPOSE_FILE" exec -T db pg_isready -U campbridge -d campbridge >/dev/null 2>&1 ||
	die "PostgreSQL did not become ready."

printf 'Applying migrations and seed...\n'
bun run db:migrate
bun run db:seed

printf 'Starting backend at http://localhost:4000...\n'
(cd apps/backend && exec bun src/index.ts) &
BACKEND_PID=$!

printf 'Starting frontend at http://localhost:3000...\n'
(cd apps/frontend && PORT=3000 exec bun run dev) &
FRONTEND_PID=$!

if ! wait_http "http://127.0.0.1:4000/api/health" "127.0.0.1/4000" 60 "$BACKEND_PID" "$FRONTEND_PID"; then
	die "Backend did not become ready at http://localhost:4000/api/health."
fi
if ! wait_http "http://127.0.0.1:3000/login" "127.0.0.1/3000" 60 "$BACKEND_PID" "$FRONTEND_PID"; then
	die "Frontend did not become ready at http://localhost:3000/login."
fi

printf '\nCampBridge is ready at http://localhost:3000 (API http://localhost:4000).\n'
printf 'Press Ctrl+C to stop all services.\n\n'
wait -n "$BACKEND_PID" "$FRONTEND_PID"
