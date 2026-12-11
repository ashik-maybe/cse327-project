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

`verify` runs the shared/backend/frontend typechecks, the backend and
frontend unit tests, and the frontend lint. Against a Postgres test
database, `cd apps/backend && bun run test:integration` runs the HTTP/DB
integration suite.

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
`AI_PROVIDER=auto` (default) falls back deterministically on any remote
failure; `AI_PROVIDER=remote` fails fast at startup on incomplete config and
returns explicit errors instead of falling back. Unknown `AI_PROVIDER`
values refuse to start.

Offline option (local LLM via mise + llama.cpp): run `mise install`,
`mise run download-llama-model`, then `mise run serve-local-ai` and point the
backend at `http://localhost:8080/v1` (see `.env.example`). With the default
`AI_PROVIDER=auto`, the backend falls back deterministically when the local
server is down (backup semantics). For the compose-containerized API, the loopback bind is unreachable from the container, so use `mise run serve-local-ai-exposed` and `AI_BASE_URL=http://host.containers.internal:8080/v1` (trusted LAN/dev only; see `docs/05-ai.md`). Audio intake still requires a cloud
OpenAI-compatible endpoint that supports audio input; local llama.cpp cannot
transcribe audio.

## OAuth (optional)

Google/Facebook/GitHub sign-in uses backend-owned routes (the frontend just
links to them). Login and register pages show **Continue with
Google/Facebook/GitHub** buttons.

Set these in `.env` (see `.env.example`):

```bash
APP_BASE_URL=http://localhost:3000
# Google
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:4000/api/auth/oauth/google/callback
# Facebook
FACEBOOK_APP_ID=...
FACEBOOK_APP_SECRET=...
FACEBOOK_REDIRECT_URI=http://localhost:4000/api/auth/oauth/facebook/callback
FACEBOOK_API_VERSION=v20.0
# GitHub
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GITHUB_REDIRECT_URI=http://localhost:4000/api/auth/oauth/github/callback
```

Local redirect URIs (must match provider config exactly):

- Google: `http://localhost:4000/api/auth/oauth/google/callback`
- Facebook: `http://localhost:4000/api/auth/oauth/facebook/callback`
- GitHub: `http://localhost:4000/api/auth/oauth/github/callback`

Google setup (practical): in Google Cloud Console, create/select a project,
configure the OAuth consent screen, then create an **OAuth 2.0 Client ID** (Web
application). Add the Google redirect URI above as an authorized redirect URI.
Copy the client ID/secret into `.env`.

Facebook setup (practical): in Meta for Developers, create an app and add
**Facebook Login**. In Facebook Login settings, add the Facebook redirect URI
above as a valid OAuth redirect URI. Copy the App ID/secret into `.env` (keep
the app in the appropriate mode for the testers you use).

GitHub setup (practical): in GitHub, go to **Settings -> Developer settings ->
OAuth Apps** and register a new app. Set the homepage URL to
`http://localhost:4000` and add the GitHub redirect URI above as the
authorization callback URL. Copy the client ID/secret into `.env`. No app
review or test users are required. GitHub may keep an email private, so the
backend resolves it via `/user/emails` and requires a verified email (primary preferred).

Behavior notes: Google is the primary/rock-solid provider. Binding a Google
identity to a pre-existing password account by verified email is **off by
default** (`GOOGLE_AUTO_LINK_EXISTING_EMAIL=true` opts in): control of a
Google identity for a matching email must not silently take over an existing
password account. When off, that case is rejected with a link-conflict error
(the user signs in with their password instead). Facebook login
is implemented end-to-end, but it is rejected with a clear error when Facebook
does not return a usable email, or when the Facebook email already belongs to an
existing local account (no unsafe auto-link). GitHub login is implemented
end-to-end, but it is rejected with a clear error when GitHub does not return a
usable verified email, or when the GitHub email already belongs to an
existing local account (no unsafe auto-link). Start URLs accept an optional
`returnTo` same-site path (default `/dashboard`), e.g.
`/api/auth/oauth/google/start?returnTo=/dashboard`.
