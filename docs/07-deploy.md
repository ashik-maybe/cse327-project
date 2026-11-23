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
(and `DATABASE_URL` if needed) in the environment before `up` for anything
beyond a local demo.

The `db` port is published on `127.0.0.1` only. Change `POSTGRES_PASSWORD` and `DATABASE_URL` together when overriding credentials.

Local, non-container development is described in the root
[`README.md`](../README.md).
