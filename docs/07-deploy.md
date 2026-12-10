# Deployment

Podman Compose: root [`podman-compose.yml`](../podman-compose.yml).

Services:

- `db` — `postgres:16.4-alpine`, data in the `db_data` volume, `pg_isready` healthcheck.
- `api` — `apps/backend/Containerfile` (`oven/bun`, non-root `bun` user), waits for `db` to be
  healthy and runs `bun db:migrate && bun src/index.ts` on start. Migrations take a Postgres
  advisory lock, so concurrent API boots cannot race. Case-attachment uploads persist in the
  `api_uploads` volume mounted at `/app/apps/backend/data/uploads` (include it in backups).
- `web` — `apps/frontend/Containerfile` (builder `oven/bun`, runner `node:20.18.1-slim` using
  Next.js standalone output, non-root `node` user). Waits for the `api` healthcheck.

Ports: web 3000, api 4000, db 5432.

`BACKEND_URL` is a build-time argument for the web image (default
`http://api:4000`), along with `NEXT_PUBLIC_API_BASE_URL` and
`NEXT_PUBLIC_DEMO_LOGIN` (both must be set at build time — `NEXT_PUBLIC_*`
values assigned only at container runtime have no effect on the built
client bundle). Next.js bakes the API rewrite destination into
`.next/routes-manifest.json` during `bun run build`, so changing the API host
requires rebuilding the web image, not just restarting it.

```bash
podman compose -f podman-compose.yml up --build
podman compose -f podman-compose.yml down
```

The database volume persists across `down`; use `down -v` to reset it.

The compose defaults are for local development only. Set `SESSION_SECRET`
(and credentials) in the environment before `up` for anything beyond a local
demo.

Local AI from the `api` container cannot reach a host-loopback `llama-server`; run `mise run serve-local-ai-exposed` (LAN-exposed, trusted networks only) and set `AI_BASE_URL=http://host.containers.internal:8080/v1` (see [`docs/05-ai.md`](05-ai.md)).

The `db` port is published on `127.0.0.1` only. `POSTGRES_PASSWORD` and the API
`DATABASE_URL` default are coupled in `podman-compose.yml`; change both together
when overriding credentials (or set `DATABASE_URL` explicitly). In
`production`, startup fails fast unless `SESSION_SECRET` is a non-default value
of at least 32 characters.

Optional backend env: `SESSION_TTL_HOURS` sets session lifetime in hours
(default `168`, valid range `1-720`); `TRUST_PROXY` controls trust of
`X-Forwarded-For` (`false` by default; set `true` only behind a trusted reverse
proxy).

> **Warning:** with `TRUST_PROXY=true` the API uses `X-Forwarded-For` to key
> rate limits. Enable it only when the app sits behind a trusted reverse proxy
> that overwrites that header; if the API is directly exposed, clients can
> spoof `X-Forwarded-For` to bypass rate limiting.

Demo users/data are seeded manually and only when `SEED_DEMO=1` (for example:
`podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed`).
The demo login shortcuts require `NEXT_PUBLIC_DEMO_LOGIN=true` at build time
(frontend build arg/env; default is `false`).

Fresh demo path: start `db`, run migrations, then run the guarded seed (or use
`./dev.sh` for local dev). The API container runs migrations on start; seeding
remains a manual step. CI runs on every push/PR: `bun run verify`, the frontend
build, DB-backed integration tests, a migration-drift check
(`drizzle-kit generate` must be a no-op), and a containers job that builds both
images and boots the full compose stack. Locally, `bun run smoke`
(`scripts/smoke.sh`) checks the API against a throwaway database and keeps the
backend log for diagnosis on failure.

Local, non-container development is described in the root
[`README.md`](../README.md).
