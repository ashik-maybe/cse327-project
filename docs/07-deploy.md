# Deployment

Podman Compose: root [`podman-compose.yml`](../podman-compose.yml).

Services:

- `db` — `postgres:16`, data in the `db_data` volume, `pg_isready` healthcheck.
- `api` — `apps/backend/Containerfile` (`oven/bun`), waits for `db` to be
  healthy and runs `bun db:migrate && bun src/index.ts` on start.
- `web` — `apps/frontend/Containerfile` (builder `oven/bun`, runner
  `node:20-slim`).

Ports: web 3000, api 4000, db 5432.

`BACKEND_URL` is a build-time argument for the web image (default
`http://api:4000`). Next.js bakes the API rewrite destination into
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

The `db` port is published on `127.0.0.1` only. `POSTGRES_PASSWORD` and the API
`DATABASE_URL` default are coupled in `podman-compose.yml`; change both together
when overriding credentials (or set `DATABASE_URL` explicitly). In
`production`, startup fails fast unless `SESSION_SECRET` is a non-default value
of at least 32 characters.

Optional backend env: `SESSION_TTL_HOURS` sets session lifetime in hours
(default `168`, valid range `1-720`); `TRUST_PROXY` controls trust of
`X-Forwarded-For` (`false` by default; set `true` only behind a trusted reverse
proxy).

Demo users/data are seeded manually and only when `SEED_DEMO=1` (for example:
`podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed`).
The demo login shortcuts require `NEXT_PUBLIC_DEMO_LOGIN=true` at build time
(frontend build arg/env; default is `false`).

Fresh demo path: start `db`, run migrations, then run the guarded seed (or use
`./dev.sh` for local dev). The API container runs migrations on start; seeding
remains a manual step. CI runs `bun run verify`, the frontend build and
integration tests; `bun run smoke` checks the API against a throwaway database.

Local, non-container development is described in the root
[`README.md`](../README.md).
