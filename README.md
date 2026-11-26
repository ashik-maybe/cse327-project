# CampBridge

Volunteer coordination app for CSE 327. Bun workspace with a Next.js
frontend, Elysia backend, PostgreSQL, and shared TypeScript contracts.

## Local setup

```bash
bun install
cp .env.example .env
podman compose -f podman-compose.yml up -d db
bun run db:migrate
SEED_DEMO=1 bun run db:seed
```

Start the backend and frontend in separate terminals:

```bash
bun run backend:dev
bun run frontend:dev
```

For a temporary demo session, use the convenience launcher:

```bash
chmod +x ./dev.sh
./dev.sh
```

It starts PostgreSQL, applies migrations, seeds demo data, and runs both apps.
Press `Ctrl+C` to stop them and PostgreSQL; the database volume is preserved.

Open <http://localhost:3000>. The API runs at
<http://localhost:4000>.

Demo seed is manual and guarded by `SEED_DEMO=1` (it is skipped otherwise).
For a fresh demo, start `db`, run `db:migrate`, then run `db:seed` with
`SEED_DEMO=1` (or use `./dev.sh` / the compose flow below).

## Verification

```bash
bun run verify
cd apps/frontend && bun run build
```

`verify` runs the shared/backend/frontend typechecks, the backend tests, and
the frontend lint.

## Containers

Build and run the full stack with Podman:

```bash
podman compose -f podman-compose.yml up --build
```

Open <http://localhost:3000>. The API container applies migrations on start.
Seed demo data manually when you want the demo fixtures
(`SEED_DEMO=1`), for example:
`podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed`.
Seeded data lives in the `db_data` volume and persists between runs.

`BACKEND_URL` is baked into the web build (default `http://api:4000`), so a
change to the API host requires rebuilding the `web` image.
`NEXT_PUBLIC_DEMO_LOGIN` is also a build-time flag (default `false`); set it to
`true` only for local/demo web builds where you want the login shortcuts.

Compose defaults are local-dev only. `POSTGRES_PASSWORD` and the API
`DATABASE_URL` default are coupled in `podman-compose.yml` (override both
together if you change credentials). Optional backend env: `SESSION_TTL_HOURS`
(default `168`, range `1-720`) and `TRUST_PROXY` (`false` by default; set `true`
only behind a trusted reverse proxy).

## AI (optional)

AI endpoints work without credentials using a deterministic fallback. To use a
remote model, point the backend at any OpenAI-compatible endpoint:

```bash
AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
AI_API_KEY=...
AI_MODEL=...
```

Gemini is one option; OpenAI, Ollama, vLLM and similar services work with the
same configuration. `GEMINI_API_KEY` / `GEMINI_MODEL` are accepted as aliases.
