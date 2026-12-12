# CampBridge — Operations, Demo & Release

What this covers: compose/container topology, local development, consolidated configuration, mise/local AI ops, scripts, CI, demo walkthrough, implementation status, release-proof/launch checklist, and troubleshooting. Read when deploying, demoing, running verification, or diagnosing environment issues.

## Runtime topology and compose

`podman-compose.yml` (works with `podman compose` or `docker compose`) defines three services:

| Service | Image / build | Ports | Volumes / health | Depends on |
|---|---|---|---|---|
| `db` | `docker.io/library/postgres:16.4-alpine` | `127.0.0.1:5432:5432` (loopback only) | `db_data:/var/lib/postgresql/data`; healthcheck `pg_isready -U campbridge -d campbridge` (5s interval/timeout, 10 retries, 5s start period) | — |
| `api` | build context `.`, `dockerfile: apps/backend/Containerfile` | `4000:4000` | `api_uploads:/app/apps/backend/data/uploads`; healthcheck `bun -e "fetch('http://127.0.0.1:4000/api/health')..."` (10s interval, 5s timeout, 6 retries, 20s start); `restart: unless-stopped` | `db` (service_healthy) |
| `web` | build context `.`, `dockerfile: apps/frontend/Containerfile`, build args `BACKEND_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_DEMO_LOGIN` | `3000:3000` | runner env `AUTH_COOKIE_NAME`; `restart: unless-stopped` | `api` (service_healthy) |

Compose defaults:
- `db`: `POSTGRES_USER=campbridge`, `POSTGRES_PASSWORD=${POSTGRES_PASSWORD:-campbridge}`, `POSTGRES_DB=campbridge`.
- `api` env: `DATABASE_URL=${DATABASE_URL:-postgres://campbridge:${POSTGRES_PASSWORD:-campbridge}@db:5432/campbridge}`, `PORT=4000`, `SESSION_SECRET=${SESSION_SECRET:-campbridge-development-secret}`, `CORS_ORIGIN=${CORS_ORIGIN:-http://localhost:3000}`, `AUTH_COOKIE_NAME=${AUTH_COOKIE_NAME:-campbridge_session}`, `APP_BASE_URL=${APP_BASE_URL:-http://localhost:3000}`, `TRUST_PROXY=${TRUST_PROXY:-false}`, `SESSION_TTL_HOURS=${SESSION_TTL_HOURS:-168}`, `SEED_DEMO=${SEED_DEMO:-0}`, `AI_BASE_URL/AI_API_KEY/AI_MODEL` (blank), `AI_PROVIDER=auto`, `AI_TIMEOUT_MS=10000`, `AI_LOCAL_BASE_URL/AI_LOCAL_API_KEY/AI_LOCAL_MODEL` (blank), `AI_LOCAL_TIMEOUT_MS=120000`, `WHISPER_BASE_URL` (blank), `GEMINI_API_KEY/GEMINI_MODEL` (blank), Google/Facebook/GitHub OAuth vars with local callback defaults, `GOOGLE_AUTO_LINK_EXISTING_EMAIL=false`, `FACEBOOK_API_VERSION=v20.0`.
- `web` build args: `BACKEND_URL=${BACKEND_URL:-http://api:4000}`, `NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL:-/api}`, `NEXT_PUBLIC_DEMO_LOGIN=${NEXT_PUBLIC_DEMO_LOGIN:-false}`.

Important defaults/caveats:
- Compose does **not** set `NODE_ENV`, so the API defaults to `development`: production secret assertions are off and cookies lack `Secure`. Set `NODE_ENV=production` (and real secrets) explicitly for any non-local deployment.
- `POSTGRES_PASSWORD` and the default `DATABASE_URL` are coupled; override both together or set `DATABASE_URL` explicitly. The DB port is only published on `127.0.0.1`; API/web are published on all interfaces by compose.
- The API container runs `sh -c "bun db:migrate && exec bun src/index.ts"`. Seeding is manual and guarded: `podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed`.
- Data persistence: `db_data` survives `down`; reset with `down -v`. Attachment files live in `api_uploads` (mounted at `/app/apps/backend/data/uploads`); **the SQL backup scripts do not back up this volume**.
- Commands: `podman compose -f podman-compose.yml up --build`, `... down`, `... down -v`.

## Container images

**Backend (`apps/backend/Containerfile`)**:
- `FROM oven/bun:1.4.5`, WORKDIR `/app`; copies root `package.json` + `bun.lock` + workspace manifests (`packages/shared`, `apps/frontend`, `apps/backend`), `bun install --frozen-lockfile`; installs `ffmpeg` via apt with `--no-install-recommends` and cleans apt lists; copies `packages/shared` and `apps/backend`; WORKDIR `/app/apps/backend`.
- Creates `/app/apps/backend/data/uploads/case-attachments` owned by `bun:bun`; sets non-secret ENV `PORT=4000`, `CORS_ORIGIN=http://localhost:3000`, `AUTH_COOKIE_NAME=campbridge_session`; `EXPOSE 4000`; `USER bun`; `CMD ["sh","-c","bun db:migrate && exec bun src/index.ts"]` (migrations safe across concurrent boots via advisory lock).

**Frontend (`apps/frontend/Containerfile`)**:
- Builder `FROM oven/bun:1.4.5`; workspace-aware install with root lockfile; copies shared + frontend; build-time `ARG`+`ENV` `BACKEND_URL=http://api:4000`, `NEXT_PUBLIC_API_BASE_URL=/api`, `NEXT_PUBLIC_DEMO_LOGIN=false`; runs `bun run build` (Next standalone output).
- Runner `FROM node:20.18.1-slim`; WORKDIR `/app`; ENV `NODE_ENV=production`, `PORT=3000`, `HOSTNAME=0.0.0.0`, `AUTH_COOKIE_NAME=campbridge_session`; copies standalone server, static, and public; `EXPOSE 3000`; `USER node`; `CMD ["node","apps/frontend/server.js"]`.

`.dockerignore` excludes `node_modules` (at any depth), `.env`/`.env.*` (with `!**/.env.example` re-included), `.git`, `.next`, `dist`, `build`, `coverage`, and `*.log`.

## Local development

Manual path (root README):

```bash
bun install
cp .env.example .env
podman compose -f podman-compose.yml up -d db
bun run db:migrate
SEED_DEMO=1 bun run db:seed
# terminal 1
bun run backend:dev     # cd apps/backend && bun run dev = bun run --watch src/index.ts
# terminal 2
bun run frontend:dev    # cd apps/frontend && bun run dev = next dev
```

Open `http://localhost:3000` (API `http://localhost:4000`). Root scripts: `dev` (`./dev.sh`), `dev:local-ai` (`./dev.sh --local-ai`), `backend:dev`, `frontend:dev`, `db:generate`, `db:migrate`, `db:seed`, `verify`, `smoke`, `e2e:api`.

**`dev.sh`** (requires `podman` and `bun`; executable; usage `./dev.sh [--local-ai]`):
1. Parses arguments (`--local-ai`, `-h|--help`; unknown options exit 2). Parses `.env` line-by-line as `KEY=VALUE` data (does **not** source/execute shell), stripping surrounding quotes and CR; exports valid identifier keys. Warns if `.env` is missing and continues with development defaults.
2. Fails early if ports `3000` or `4000` are in use.
3. Defaults (if not set): `NODE_ENV=development`, `PORT=4000`, `DATABASE_URL=postgres://campbridge:campbridge@localhost:5432/campbridge`, `CORS_ORIGIN=http://localhost:3000`, `SESSION_SECRET=campbridge-development-secret`, `AUTH_COOKIE_NAME=campbridge_session`, `NEXT_PUBLIC_API_BASE_URL=/api`, `NEXT_PUBLIC_DEMO_LOGIN=true`, `SEED_DEMO=1`.
4. With `--local-ai`: requires `mise` plus both cached models (`~/.cache/campbridge-ai/qwen2.5-1.5b-instruct-q4_k_m.gguf`, `ggml-model-q4_0.bin`) and free ports `8080`/`8081` (fails clearly if a port is occupied). Starts `llama-server` (flags matching `serve-local-ai`) and `whisper-server` (`-l bn -t 4`) on loopback with logs in `${TMPDIR:-/tmp}/campbridge-dev-{llama,whisper}.log`, waiting for both endpoints. Wires host-loopback env for the host backend: `AI_LOCAL_BASE_URL=http://127.0.0.1:8080/v1`, `AI_LOCAL_MODEL=campbridge-local`, `AI_LOCAL_TIMEOUT_MS` (default `120000`), `WHISPER_BASE_URL=http://127.0.0.1:8081`. If no cloud tier is configured (including `GEMINI_*` aliases), also promotes llama to primary via `AI_BASE_URL=http://127.0.0.1:8080/v1`, `AI_API_KEY=local`, `AI_MODEL=campbridge-local`, `AI_TIMEOUT_MS` (default `120000`). Warns when `AI_PROVIDER=fallback`. Both servers are stopped on exit.
5. `podman compose -f podman-compose.yml up -d db`, waits up to 30×1s for `pg_isready -U campbridge -d campbridge`, runs `bun run db:migrate` and `bun run db:seed`.
6. Starts backend `(cd apps/backend && exec bun src/index.ts)` on port 4000 (no watch) and frontend `(cd apps/frontend && PORT=3000 exec bun run dev)`; waits up to 60s for `GET /api/health` and `GET /login` before printing the ready message. Fails fast if either child exits during startup. Then waits on either process.
7. Trap cleanup on INT/TERM/EXIT stops frontend/backend (TERM then KILL after 5s), local AI servers started by `dev.sh`, and PostgreSQL via `podman compose -f podman-compose.yml down` (volume preserved). `dev.sh` is self-contained: when it exits, everything it started is stopped.

Compose demo seed: `podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed`. The compose DB container starts with empty data; the API applies migrations on boot but does not seed.

## Consolidated environment reference

Full backend semantics/validation live in [02-backend.md](02-backend.md#environment-reference); AI-specific detail in [03-ai.md](03-ai.md#configuration). This table is the single-glance map of every variable and where it is read.

| Variable | Default | Read by / caveat |
|---|---|---|
| `NODE_ENV` | `development` | Backend: `production` enables secret assertions + `Secure` cookies. Frontend runner sets `production`; compose/api does not. |
| `PORT` | `4000` (backend) / `3000` (frontend runner) | Backend listen port; frontend standalone server |
| `DATABASE_URL` | `postgres://campbridge:campbridge@localhost:5432/campbridge` | Backend DB connection; compose derives from `POSTGRES_PASSWORD` by default |
| `POSTGRES_PASSWORD` | `campbridge` (compose) | Compose DB password; checked by backend production assertion (not in `env` object) |
| `CORS_ORIGIN` | `http://localhost:3000` | Backend CORS + CSRF allowlist |
| `APP_BASE_URL` | `http://localhost:3000` | Backend OAuth/error redirects and `returnTo` origin validation |
| `SESSION_SECRET` | `campbridge-development-secret` | Backend HMAC for session + OAuth pending cookies; production requires non-default ≥32 chars |
| `AUTH_COOKIE_NAME` | `campbridge_session` | Backend session cookie; frontend `proxy.ts` runtime check; container runner env; must match across api/web |
| `SESSION_TTL_HOURS` | `168` | Backend; valid 1–720 else 168 |
| `TRUST_PROXY` | `false` | Backend; `"true"` trusts first `X-Forwarded-For` for rate limits; spoofable if directly exposed |
| `SEED_DEMO` | `0` / unset | `db/seed.ts` only; exact `"1"` runs seed |
| `AI_PROVIDER` | `auto` | `auto\|remote\|fallback`; unknown throws startup |
| `AI_BASE_URL` | Gemini URL if `GEMINI_API_KEY` set else `""` | Backend cloud tier (audio-capable) |
| `AI_API_KEY` | `GEMINI_API_KEY` else `""` | Backend cloud tier |
| `AI_MODEL` | `GEMINI_MODEL` else `""` | Backend cloud tier |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | `""` | Aliases for `AI_API_KEY` / `AI_MODEL` (key also defaults base URL) |
| `AI_TIMEOUT_MS` | `10000` | Backend cloud tier timeout; 1000–120000 else default |
| `AI_LOCAL_BASE_URL` / `AI_LOCAL_MODEL` | `""` | Backend local text-only tier (both required to enable) |
| `AI_LOCAL_API_KEY` | `""` | Optional local tier bearer |
| `AI_LOCAL_TIMEOUT_MS` | `120000` | Backend local tier timeout; 1000–120000 else default |
| `WHISPER_BASE_URL` | `""` | Backend local Whisper endpoint; non-empty enables Whisper |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | `""` / `""` / `http://localhost:4000/api/auth/oauth/google/callback` | Backend Google OAuth |
| `GOOGLE_AUTO_LINK_EXISTING_EMAIL` | `false` | Backend opt-in auto-link |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` / `FACEBOOK_REDIRECT_URI` | `""` / `""` / `http://localhost:4000/api/auth/oauth/facebook/callback` | Backend Facebook OAuth |
| `FACEBOOK_API_VERSION` | `v20.0` | Backend Graph version |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `GITHUB_REDIRECT_URI` | `""` / `""` / `http://localhost:4000/api/auth/oauth/github/callback` | Backend GitHub OAuth |
| `NEXT_PUBLIC_API_BASE_URL` | `/api` | Frontend **build-time** (client bundle); Containerfile/compose build arg |
| `NEXT_PUBLIC_DEMO_LOGIN` | `false` | Frontend **build-time** login demo buttons; Containerfile/compose default false, `dev.sh` true |
| `BACKEND_URL` | `http://localhost:4000` (`next.config.ts`) / `http://api:4000` (Containerfile/compose build arg) | Frontend **build-time** API rewrite destination; changing requires rebuild |
| `TEST_DATABASE_URL` | `postgres://campbridge:campbridge@localhost:5432/campbridge_test` (test helper fallback) | Backend integration tests + CI |
| `SMOKE_PORT` | `4099` | `scripts/smoke.sh` throwaway backend port |
| `BASE_URL`, `VOLUNTEER_EMAIL`, `VOLUNTEER_PASSWORD`, `LEAD_EMAIL`, `LEAD_PASSWORD`, `E2E_TIMEOUT_MS`, `E2E_GLOBAL_TIMEOUT_MS` | `http://localhost:4000`, seeded demo creds, `15000`, `120000` | `scripts/e2e-release.mjs` |

Build-time/container caveat: `NEXT_PUBLIC_*` values assigned only at container runtime have no effect on the built client bundle; `BACKEND_URL` is baked into `.next` rewrites at build time, so changing API host requires rebuilding the web image. `dev.sh` exports env to host processes, not containers except via compose env interpolation when invoking `podman compose`.

## Mise / local AI operations

`mise install` installs pinned tools: `github:ggml-org/llama.cpp = "b13361"`, `github:ggml-org/whisper.cpp = "b4938"`, `ffmpeg = "9.1.0"`. Tasks (full detail in [03-ai.md](03-ai.md#local-offline-stack-mise)):

| Task | Command behavior |
|---|---|
| `mise run download-llama-model` | Downloads `Qwen/Qwen2.5-1.5B-Instruct-GGUF` `qwen2.5-1.5b-instruct-q4_k_m.gguf` to `~/.cache/campbridge-ai/` via `.tmp` + mv + sha256sum |
| `mise run serve-local-ai` | `llama-server ... --host 127.0.0.1 --port 8080 -c 4096 -t 4 --alias campbridge-local` |
| `mise run serve-local-ai-exposed` | Same with `--host 0.0.0.0`; **unauthenticated LAN exposure, trusted dev networks only** |
| `mise run download-whisper-model` | Downloads `SayedShaun/bengali-whisper-medium-ggml` `ggml-model-q4_0.bin` to `~/.cache/campbridge-ai/` |
| `mise run serve-whisper` | `whisper-server --model .../ggml-model-q4_0.bin --host 127.0.0.1 --port 8081 -l bn -t 4` |

Containers cannot reach host loopback (`127.0.0.1`). For compose API: use `serve-local-ai-exposed` and `AI_BASE_URL`/`AI_LOCAL_BASE_URL=http://host.containers.internal:8080/v1`; for Whisper, run `whisper-server` bound beyond loopback (no exposed mise task exists — invoke manually with `--host 0.0.0.0`) and set `WHISPER_BASE_URL=http://host.containers.internal:8081`. The backend image includes `ffmpeg` for Whisper normalization; Next rewrite timeout is raised to 300s. Cloud primary + local fallback config: set `AI_BASE_URL/AI_API_KEY/AI_MODEL` plus `AI_LOCAL_BASE_URL/AI_LOCAL_MODEL`; local llama as primary sets `AI_BASE_URL=http://localhost:8080/v1`, `AI_API_KEY=local`, `AI_MODEL=campbridge-local`, `AI_TIMEOUT_MS=120000`.

## Operational scripts

| Script | Usage / behavior |
|---|---|
| `scripts/backup-db.sh [output-file]` | Default `backups/campbridge-<UTC>.sql` (creates dir). Chooses `podman-compose`, `podman compose`, `docker compose`, else local `pg_dump "$DATABASE_URL"` (requires `DATABASE_URL` and `pg_dump`). Flags `--no-owner --no-privileges`; dumps via `compose exec -T db pg_dump -U ${POSTGRES_USER:-campbridge} -d ${POSTGRES_DB:-campbridge}`. Writes temp file in target dir, fails on empty output or missing `PostgreSQL database dump complete` footer, atomically `mv`s on success (failed/interrupted run cleans temp via trap). **SQL only** — does not back up `api_uploads` attachment files; back that volume up separately. |
| `scripts/restore-db.sh <backup-file>` | Requires existing file; prints overwrite warning; uses compose `exec -T db psql -v ON_ERROR_STOP=1 --single-transaction -U ... -d ...` or local `psql -v ON_ERROR_STOP=1 --single-transaction "$DATABASE_URL"`; aborts on first SQL error. Overwrites target data. |
| `scripts/smoke.sh` (`bun run smoke`) | Requires `podman`, `bun`, `curl`; fails if `SMOKE_PORT` (default 4099) in use. Starts compose `db`, waits for `pg_isready`, drops/creates database `campbridge_smoke` on `localhost:5432` (URL `postgres://campbridge:campbridge@localhost:5432/campbridge_smoke`), runs backend migrate + `SEED_DEMO=1` seed, starts backend with `NODE_ENV=development`, `PORT=$SMOKE_PORT`, `DATABASE_URL=$DB_URL`, `AUTH_COOKIE_NAME=campbridge_session`, `CORS_ORIGIN=http://localhost:3000`, logs to `/tmp/campbridge-smoke.log`. Waits up to 30s for `/api/health`, then checks `/api/ready`, login as `volunteer@campbridge.local/demo1234` (cookie jar `/tmp/campbridge-smoke.jar`), `GET /api/cases`, `GET /api/cases/export`, `GET /api/safety`, `POST /api/ai/case-intake {"sampleId":"sample-1"}`. Cleanup kills server, drops `campbridge_smoke`, removes jar/log on success; on failure tails last 50 log lines and keeps jar/log. Leaves compose `db` running. |
| `scripts/e2e-release.mjs` (`bun run e2e:api` / `node scripts/e2e-release.mjs`) | Dependency-free API-only flow (not browser E2E); requires running backend with seeded demo accounts. Env defaults: `BASE_URL=http://localhost:4000`, volunteer `volunteer@campbridge.local/demo1234`, lead `lead@campbridge.local/lead1234`, `E2E_TIMEOUT_MS=15000`, `E2E_GLOBAL_TIMEOUT_MS=120000`. Steps: GET health + ready; volunteer login; POST case (`health/medium/new`, expects 200/201, asserts `created===true` and summary); `GET /api/cases?scope=mine&limit=5` includes new case; POST mark-contacted sets `lastContactedAt` and clears `nextContactAt`; GET `/api/cases/export?mode=redacted` asserts header starts `id,category,urgency,status` and `x-export-truncated` exists; POST safety (`other/low`, no original) asserts `status:"new"` and no `originalDescription` key; lead login; `GET /api/audit-logs?limit=10` contains `case.export`; prints PASS/FAIL and exits non-zero on failure. Not wired into CI. |

## CI (`.github/workflows/verify.yml`)

Triggers on `push` and `pull_request`. Configured jobs:

1. **`verify`** (ubuntu-latest, service `postgres:16`, DB `campbridge_test`, user/pass `campbridge`, healthcheck; env `DATABASE_URL` and `TEST_DATABASE_URL` both `postgres://campbridge:campbridge@localhost:5432/campbridge_test`):
   - checkout pinned SHA (`actions/checkout` v4.2.2), setup-bun pinned SHA (`oven-sh/setup-bun` v2.2.0, bun `1.4.5`), `bun install --frozen-lockfile`;
   - apply migrations: `DATABASE_URL="$TEST_DATABASE_URL" bun run db:migrate` in `apps/backend`;
   - `bun run verify` from root (shared typecheck → backend typecheck → `bun test src` → frontend typecheck → frontend `bun test` → frontend `eslint`);
   - frontend build: `bun run build` in `apps/frontend`;
   - integration tests: `bun run test:integration` in `apps/backend` against the migrated test DB;
   - migration drift check: `bun run db:generate` in `apps/backend`, then fail if `git status --porcelain -- apps/backend/drizzle` is non-empty.
2. **`containers`** (ubuntu-latest):
   - build both images with Docker (`docker build -f apps/backend/Containerfile -t campbridge-api:ci .` and web);
   - `docker compose -f podman-compose.yml up -d --build`;
   - poll `http://localhost:4000/api/health` up to 60×2s (logs api/db/web tail on failure);
   - `curl -sf http://localhost:4000/api/ready`;
   - poll `http://localhost:3000/login` up to 60×2s (logs web/api tail on failure);
   - `docker compose ... down` via an `EXIT` trap.

CI does not run `scripts/smoke.sh`, `scripts/e2e-release.mjs`, or any browser tests. Note: this repo snapshot shows CI config and scripts; they were not executed by the author of these docs.

## Demo walkthrough and credentials

Demo seed (requires `SEED_DEMO=1`): `bun run db:seed` or compose `exec -e SEED_DEMO=1 api bun run db:seed`. Accounts:

| Role | Email | Password |
|---|---|---|
| Volunteer | `volunteer@campbridge.local` | `demo1234` |
| Volunteer | `amina@campbridge.local` | `demo1234` |
| Volunteer | `rafiq@campbridge.local` | `demo1234` |
| Team lead | `lead@campbridge.local` | `lead1234` |
| Team lead | `nusrat@campbridge.local` | `lead1234` |

Seed contents: 5 users (Demo Lead, Nusrat Jahan, Demo Volunteer, Amina Khatun, Rafiq Hasan); 12 service points; 18 cases across shelter/health/food/WASH/protection/other with contact details, stale/overdue/recent states and varied assignees; 25 case notes; 83 case timeline events; 7 safety reports covering all statuses with checklists/assignments; 20 safety timeline events. Additional teammate accounts are for assignment/admin realism; the two primary demo logins stay `volunteer@campbridge.local` and `lead@campbridge.local`. Seed idempotency caveats (existing user passwords/roles not reset; notes matched by exact text; seed-marked events refreshed) are in [02-backend.md](02-backend.md#seed-srcdbseedts).

Demo login shortcut buttons only appear when the frontend was built/dev-started with `NEXT_PUBLIC_DEMO_LOGIN=true` (`dev.sh` sets it; compose/Containerfile default false).

Suggested walkthrough:
1. Open `http://localhost:3000/login`; sign in as Volunteer (or click demo fill).
2. Dashboard: summary cards and quick actions; open Cases.
3. New case: use a Bangla sample or pasted Bangla text → Analyze → Apply to form → save; or Voice mode: record/upload WAV/MP3/WebM/OGG/M4A/MP4 → Analyze → Apply → save; confirm `source:"voice"`/AI provider shown. Open the case: details, notes, timeline, follow-up suggestion, attachments.
4. Safety: create report; on New report paste an original note → Anonymize preview (regex; opt-in AI cleanup) → fill description; optionally store original; save. As Lead: change status/assignee, mark safe or needs follow-up, edit checklist, view timeline.
5. Map: filter by category, search, clear filters, select list item ↔ marker sync, Near me sort, open directions. As Lead: `/map/manage` add/edit/deactivate/reactivate a point.
6. Offline: go offline (or stop backend), create a case / change status / mark contacted → show pending badge and queued status; reconnect → replay syncs once without duplicates; simulate a permanent 4xx to see the failed-sync retry/dismiss banner (optional).
7. Settings: switch EN/BN, toggle theme, request notification permission + send test local notification, change password. As Lead: user role/disable, temp password, revoke sessions, audit log.
8. Export cases as redacted (volunteer) and full (lead); check audit log entry.

## Current implementation status (repo-verifiable)

Implemented in code:
- Auth: password register/login/logout/me/reset-password, forced-reset gate, cookie session with `sessionVersion` revocation, rate limits, admin user management, audit logs; OAuth Google/Facebook/GitHub with signed pending cookies and link rules.
- Cases: CRUD, visibility/roles, filters/pagination, possible-duplicates, CSV export (redacted/full), notes, timeline events, contact follow-ups/mark-contacted, attachments (typed MIME allowlist, size/count limits, path guards), idempotent `clientId`.
- Safety: list/create/get/events/lead PATCH (status/assignee/needsFollowUp/checklist), original-description projection, anonymize regex + optional remote.
- Service points: list/CRUD/soft-delete, lead-only mutations, map UI + manage UI.
- Dashboard summaries by role.
- AI: intake/triage/anonymize/follow-up, sample fixtures, cloud→local text failover with cooldown, cloud audio→Whisper fallback, deterministic keyword fallback, prompt wrapper/output validation, local llama.cpp/whisper mise tasks.
- Frontend: all routes above, offline Dexie queues + replay + failed-sync UI, service worker/PWA/offline page/bounded tile cache/local notifications groundwork, map, voice capture, full EN/BN UI dictionary (670/670 keys), a11y patterns, dark/light theme.
- Ops: two container images, compose stack, `dev.sh`, scripts (smoke/e2e/backup/restore), CI verify + containers jobs.

Declared test inventory (static `test(` declarations, not execution results):
- Backend `src`: 11 files / 114 declared tests.
- Backend `tests` (HTTP/DB integration): 8 files / 92 declared tests (+ `helpers.ts`).
- Frontend `tests`: 5 files / 30 declared tests.
- No browser E2E suite is checked in; `scripts/e2e-release.mjs` is API-only and not run in CI.

Known limitations and risks grounded in code:
- No server push subscription/storage/delivery; notifications are local/test only (SW has `push`/`notificationclick` handler groundwork).
- Forced-reset allowlist omits GitHub OAuth start/callback (`app.ts:47-56`), so forced-reset users hit 403 `PASSWORD_RESET_REQUIRED` on GitHub sign-in.
- `PATCH /api/cases/:id` Elysia TypeBox schema lacks nullable for `assignedTo` while shared Zod/frontend use `null` to unassign; runtime behavior of JSON `null` through TypeBox is **unverified** — test before relying on unassign.
- `GET /api/ready` reports `ai:"configured"` when only a local text tier exists (no audio capability); label means any remote/local tier configured.
- Frontend new-case AI panel probes `/api/health` (no `ai` field) and checks `h.ai === "configured"`, so its "AI not configured" note appears on successful health responses even when AI is configured; `/api/ready` is the endpoint with real AI status fields.
- Enum columns have no SQL CHECK constraints; correctness relies on shared Zod + contract-drift tests.
- Audit coverage is selective (export, OAuth, password resets, user admin); notes/safety/case edits/attachments are not audit-logged.
- Attachment files are local disk/volume only; `backup-db.sh` does not back them up.
- Offline queues cover only case create/update/mark-contacted; safety create, notes, attachments, and service-point edits are online-only; updates are last-write-wins with no conflict resolution.
- Map offline tiles are best-effort for previously viewed tiles only (bounded 120); no offline map pre-download.
- UI i18n has full EN/BN key parity, but backend error messages and some dynamic strings remain English (frontend maps known error/validation codes to localized strings).

## Release-proof matrix and launch checklist

Separate current repo facts from historical session notes:

### Current repo-verifiable gates

| Gate | Command / location | What it proves | Execution status here |
|---|---|---|---|
| Shared/backend/frontend static + unit | `bun run verify` (package.json) | Typechecks all workspaces, backend `src` tests, frontend unit tests, frontend ESLint | Configured; not executed by docs author |
| Frontend production build | `cd apps/frontend && bun run build` | Next standalone build compiles | Configured (CI); not executed here |
| DB integration | `cd apps/backend && bun run test:integration` after migrate on Postgres | HTTP flows + DB constraints/defaults | Configured (CI verify job); requires Postgres; not executed here |
| Migration drift | `cd apps/backend && bun run db:generate` + clean `git status --porcelain -- apps/backend/drizzle` | `schema.ts` matches latest snapshot | Configured in CI; not re-run here |
| Container boot | CI `containers` job / `podman compose up --build` | Both images build; compose api healthy, `/api/ready` OK, `/login` 200 | Configured in CI; not executed here |
| Throwaway smoke | `bun run smoke` (`scripts/smoke.sh`) | Fresh DB migrate/seed + health/ready/login/cases/export/safety/AI sample | Script exists; not in CI; not executed here |
| API E2E | `bun run e2e:api` (`scripts/e2e-release.mjs`) | Seeded backend API flow incl. export/audit/safety projection | Script exists; not in CI; not executed here |
| Backup/restore | `./scripts/backup-db.sh`, `./scripts/restore-db.sh` | SQL dump/restore | Scripts exist; not executed here |

### Historical proof notes (dated; not current claims)

- **2026-12-04 local session** (old release-proof doc; branch `feat/voice-map-ux`, uncommitted working changes at the time): reported PASS for `cd apps/backend && bun run typecheck`, `cd apps/backend && bun test src` (32 pass, 0 fail, 7 files), `cd apps/frontend && bun run typecheck`, `cd apps/frontend && bun test` (23 pass, 0 fail, 4 files), `cd apps/frontend && bun run lint`. Those counts are historical and stale (current declared: backend 114/11, frontend 30/5). Same session explicitly reported **NOT RUN**: DB-backed integration tests (local Postgres not running), full compose stack smoke, `scripts/smoke.sh`, `scripts/e2e-release.mjs` against a live backend, real browser voice flow, real remote AI audio, mobile browser map interaction, offline queue replay in a browser, backup/restore drill, migration apply on clean/real DB. Old status doc lines calling compose boot / DB integration / migration apply "not verified" were superseded by the current CI config, but no run log is stored in the repo.
- **2026-12-09 local note** (old status doc): i18n coverage extended, notifications groundwork added, `scripts/e2e-release.mjs` added and syntax-checked; no live smoke/e2e run in that session. Current code now has 670/670 EN/BN keys and API script present.

Still **not proven by repo evidence** (must be verified manually/infra before launch):
- Live remote AI calls (Gemini/OpenAI/local llama/Whisper) with real keys/audio.
- Real Google/Facebook/GitHub provider console redirect flows end-to-end (tests mock provider HTTP or call resolvers directly).
- Real browser walkthrough of voice record→analyze→apply→save, map/mobile interactions, offline replay, PWA/service worker in a production build.
- Backup + restore drill against a running DB and attachment volume backup.
- Production environment boot with real secrets and target Postgres.

### Functional proof matrix (manual, required before launch)

Record PASS/FAIL/BLOCKED with evidence (screenshot/log/command) per item.

**Voice intake**
- [ ] Record audio in supported browser, see playback/size/type, analyze, review draft, apply, save case (`source:"voice"`).
- [ ] Upload WAV/MP3/WebM/OGG/M4A/MP4 and complete same flow.
- [ ] Oversize/unsupported format shows explicit error and no fake success draft.
- [ ] AI unavailable/timeout/rate-limit shows explicit error; manual text entry still works.
- [ ] Microphone denied shows actionable message.
- [ ] Audio result with `provider:"fallback"` is rejected by UI with clear error.

**Case intake and accountability**
- [ ] Create case with GPS autofill, contact channel/value/consent, next-contact due date.
- [ ] Duplicate warning appears for likely duplicate; save-anyway works after confirmation.
- [ ] Assigned-to-me / overdue / stale filters and URL state work; dashboard handover counts match.
- [ ] Mark contacted clears due date and adds timeline event; status/assignment changes show timeline events.
- [ ] Attachments upload/download/delete work; invalid type/oversize rejected; 20/case cap.
- [ ] Redacted export (volunteer/lead) and full export (lead) download filtered CSV; audit entry recorded.

**Safety workflow**
- [ ] Volunteer submits safety report (default non-original storage); anonymize preview fills description (regex; opt-in AI cleanup).
- [ ] Store-original requires source text; volunteer creator can retrieve projection, lead never receives original fields.
- [ ] Lead triages status (all 6 incl. mark safe/needs follow-up), assignee, checklist; events update.
- [ ] Unauthorized role/other-user access blocked.

**Map/offline**
- [ ] Category/search filters update list+markers and URL; clear works; list↔marker selection sync.
- [ ] Near me sorts by distance; permission denied handled; directions links open.
- [ ] Network loss shows cached service points + offline/cached banner; previously viewed tiles may render from bounded cache.
- [ ] Lead `/map/manage` add/edit/deactivate/reactivate with feedback and confirm dialog.
- [ ] Offline case create / status / mark-contacted queue, pending badge, replay on reconnect/login without duplicates; permanent 4xx lands in failed-sync banner with retry/dismiss; logout purges user queues.

**Access/admin/i18n/notifications**
- [ ] Public register cannot escalate role; OAuth create/login/link-conflict/cancel/disabled error paths with real consoles.
- [ ] Lead role change/disable/temp password/revoke sessions/revoke all protections (self/last lead) work and audit.
- [ ] EN/BN switch persists across reload/SSR (`lang` attribute, numbers/dates), theme toggle + `d` hotkey.
- [ ] Local notification permission + test notification works in production SW context.

**Data/ops**
- [ ] Apply migrations 0000–0009 on target DB (fresh and existing); journal count 10; drift check clean.
- [ ] `./scripts/backup-db.sh` creates validated SQL backup; restore drill on scratch DB succeeds; back up `api_uploads` separately.
- [ ] Full compose stack boots healthy; production secrets (`NODE_ENV=production`, strong `SESSION_SECRET`, non-demo DB password) fail-closed checks pass.
- [ ] Live AI config (cloud or local) and Whisper verified with real requests.

### Launch checklist (go/no-go)

- [ ] Migrations applied and verified on target DB (plus journal recovery if upgrading an old DB — see [02-backend.md](02-backend.md#migration-runner-and-journal-recovery)).
- [ ] `bun run verify`, frontend build, backend integration suite, smoke/API E2E run against real Postgres and recorded.
- [ ] Full compose stack or production topology boots; `/api/health` and `/api/ready` OK; `/login` served.
- [ ] Manual proof matrix above complete (voice, cases/attachments/export, safety, map/offline, admin/i18n, notifications).
- [ ] Real AI provider/audio path verified, or explicitly accepted that deterministic fallback is the launch posture.
- [ ] Real OAuth provider console config verified for desired providers (or providers left unconfigured/disabled).
- [ ] Backup + restore drill (SQL **and** uploads volume) completed; retention documented.
- [ ] Production secrets confirmed non-demo (`SESSION_SECRET`, `POSTGRES_PASSWORD`/`DATABASE_URL`, `NODE_ENV=production`); `TRUST_PROXY` only behind trusted proxy.
- [ ] Role-based access spot-checked for lead-only routes/actions and safety original projection.
- [ ] Known limitations reviewed and accepted (no server push, browser E2E absent, assignment-null TypeBox risk tested, audit scope, SQL-only backups).

## Troubleshooting and runbooks

- **Migration journal recovery (skipped 0006–0008):** older DBs pre-`ad885b9` may need SQL apply + one-time journal inserts; detection SQL, verified hashes, and procedure are in [02-backend.md](02-backend.md#migration-runner-and-journal-recovery). Never re-run the INSERT twice; `__drizzle_migrations` has no unique constraint.
- **Stale cookie / `/login ↔ /dashboard` bounce:** `proxy.ts` only checks cookie presence. If `/auth/me` returns null while an invalid cookie is present, `AuthProvider` calls idempotent `POST /api/auth/logout` (clears cookie) before redirect. If bounces persist, confirm frontend calls logout (build includes `AuthProvider` fix), check `AUTH_COOKIE_NAME` matches between backend and web, and validate `SESSION_SECRET` consistency across API restarts/replicas.
- **Local AI unreachable from compose API:** container cannot reach host `127.0.0.1`; start `mise run serve-local-ai-exposed` (LAN warning) or bind your own host/port and use `http://host.containers.internal:8080`; for Whisper run `whisper-server --host 0.0.0.0 ...` manually and set `WHISPER_BASE_URL=http://host.containers.internal:8081`. Check `/api/ready` `ai`/`aiMode`/`aiMissing` (remember `ai:"configured"` may be local text-only). For text-only `AI_BASE_URL` pointed at llama.cpp, set Whisper for audio or expect cloud-audio failure fallback.
- **AI requests fail at ~30s through web proxy:** ensure frontend build includes `experimental.proxyTimeout: 300000`; check `AI_TIMEOUT_MS`/`AI_LOCAL_TIMEOUT_MS` acceptance range 1000–120000 and client `aiApi.caseIntake` timeout (120s in case-new).
- **Startup fails in production:** `SESSION_SECRET` missing/default/<32 chars; non-local DB with demo password; or `AI_PROVIDER=remote` with missing fields. Fix env; error message lists field names.
- **Compose DB auth / connection errors:** `POSTGRES_PASSWORD` and `DATABASE_URL` default are coupled; override both or set `DATABASE_URL`; `db_data` created with old password requires reset (`down -v`) or matching credentials.
- **Port already in use:** `dev.sh` checks 3000/4000; `smoke.sh` checks `SMOKE_PORT` (default 4099). Free port or override `PORT`/`SMOKE_PORT`.
- **Rate limits / 429:** Postgres fixed-window 15m buckets: auth per-IP 10, reset-password separate per-IP 10, account 10, AI per-user 30. If behind a trusted proxy overwriting `X-Forwarded-For`, set `TRUST_PROXY=true`; never set it on a directly exposed API (spoofable). Clear stale buckets only via DB maintenance if needed.
- **Smoke failure diagnosis:** backend log at `/tmp/campbridge-smoke.log` (last 50 lines printed on failure; jar at `/tmp/campbridge-smoke.jar`); cleanup drops `campbridge_smoke` database; compose `db` stays up.
- **API E2E fails:** verify backend is running with seeded demo data (`SEED_DEMO=1`), accounts match env overrides, and `BASE_URL` points at API port; script is not part of CI.
- **Migrations timeout:** migrator waits 120s for advisory lock `918273646`; another migrator may be hung; check `pg_locks`.
- **Backup looks incomplete:** script refuses empty dumps or dumps lacking the completion footer; SQL backup excludes `api_uploads` attachment files — back up the volume separately and verify restore on a scratch DB.
