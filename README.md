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

Open <http://localhost:3000>. The API container applies migrations on start;
the seeded demo data lives in the `db_data` volume and persists between runs.

`BACKEND_URL` is baked into the web build (default `http://api:4000`), so a
change to the API host requires rebuilding the `web` image.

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
