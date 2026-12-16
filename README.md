# CampBridge

Volunteer coordination app for CSE 327. A Bun workspace with a Next.js
frontend, Elysia backend, PostgreSQL, and shared TypeScript contracts.
It covers case intake and follow-up, anonymized safety reports, a service
map, offline queues, English/Bangla UI, optional AI, and optional Google,
Facebook, and GitHub sign-in.

## Video walkthrough

[![Watch the CampBridge workflow demo on YouTube](https://img.youtube.com/vi/w9JC2K6zRp4/hqdefault.jpg)](https://youtu.be/w9JC2K6zRp4)

*YouTube video (5½ min) — opens on YouTube.*

## Screenshots

<details>
<summary><strong>Dashboard</strong> — team overview, live counts, and case queue</summary>

<img src="docs/screenshots/dashboard.png" alt="CampBridge dashboard with team overview statistics, case queue, and recent safety reports" width="800">

</details>

<details>
<summary><strong>Bangla interface</strong> — full UI language toggle</summary>

<img src="docs/screenshots/dashboard-bangla.png" alt="CampBridge dashboard with Bangla navigation and labels" width="800">

</details>

<details>
<summary><strong>Dark theme</strong> — navy dark mode</summary>

<img src="docs/screenshots/dashboard-dark.png" alt="CampBridge dashboard in dark theme" width="800">

</details>

<details>
<summary><strong>AI case intake</strong> — Bangla note to English draft</summary>

<img src="docs/screenshots/case-intake-ai.png" alt="New case form showing a Bangla note and an AI draft preview with provider remote" width="800">

</details>

<details>
<summary><strong>Voice intake</strong> — audio transcription and draft</summary>

<img src="docs/screenshots/voice-intake.png" alt="New case form after uploading audio, showing transcript and AI draft summary" width="800">

</details>

<details>
<summary><strong>Case detail</strong> — follow-up suggestion, notes, and timeline</summary>

<img src="docs/screenshots/case-detail.png" alt="Case detail page with AI follow-up suggestion and notes" width="800">

</details>

<details>
<summary><strong>Safety report</strong> — anonymization with optional AI cleanup</summary>

<img src="docs/screenshots/safety-anonymize.png" alt="Safety report form with redacted anonymized preview and AI cleanup enabled" width="800">

</details>

<details>
<summary><strong>Service map</strong> — service points, categories, and directions</summary>

<img src="docs/screenshots/map.png" alt="Service map showing categorized service point markers" width="800">

</details>

## Quick start

Requires Bun 1.4.5 and Podman.

```bash
bun install
cp .env.example .env
./dev.sh
```

`./dev.sh` starts PostgreSQL, applies migrations, seeds demo data, and runs
the backend and frontend. Press `Ctrl+C` to stop all of them, including the
database container; the database volume is preserved.

With `mise` installed, `./dev.sh --local-ai` also starts local llama.cpp and
Whisper on `127.0.0.1:8080` / `127.0.0.1:8081` and stops both on exit:

```bash
mise install
mise run download-llama-model
mise run download-whisper-model
./dev.sh --local-ai
```

Run `./dev.sh --help` for options. Root shortcuts: `bun run dev` runs
`./dev.sh`, and `bun run dev:local-ai` runs `./dev.sh --local-ai`. For a manual
start, run each step yourself:

```bash
podman compose -f podman-compose.yml up -d db
bun run db:migrate
SEED_DEMO=1 bun run db:seed
# terminal 1
bun run backend:dev
# terminal 2
bun run frontend:dev
```

Open <http://localhost:3000> (the API runs at <http://localhost:4000>).
Seeded demo accounts:

| Role | Email | Password |
|---|---|---|
| Team lead | `lead@campbridge.local` | `lead1234` |
| Volunteer | `volunteer@campbridge.local` | `demo1234` |

Demo seeding only runs when `SEED_DEMO=1`.

## How to use

- **Cases:** open **Cases** or **New case**. Type a Bangla note, upload or
  record audio, or pick a sample, then click **Analyze** / **Analyze audio**,
  review the AI draft, apply it, and save. Open a case to add notes, assign it,
  record contact, suggest a follow-up, or attach files.
- **Safety reports:** open **Safety** -> **New safety report**. Write the
  original note, run **Anonymize preview** (tick **AI cleanup** if desired),
  review the anonymized text, and submit. Team leads can assign reports and
  update their status.
- **Map:** browse service points by category or search, open directions, and
  (as team lead) manage points from **Manage points**.
- **Settings:** change the interface language (English / Bangla) and theme,
  update your name/password, and (as team lead) manage roles and sessions.
- **Offline:** create/edit/mark-contacted case actions queue locally while
  offline and replay when the session and connection return.

Configuration lives in `.env` (see [`.env.example`](.env.example)); omit
optional settings to use the deterministic fallback or local defaults.

## Verification

```bash
bun run verify
cd apps/frontend && bun run build
```

`verify` runs shared/backend/frontend typechecks, backend and frontend unit
tests, and frontend lint. Against a Postgres test database,
`cd apps/backend && bun run test:integration` runs the HTTP/DB integration
suite. CI, smoke, API e2e, backup, and restore scripts are documented in
[05-operations.md](docs/05-operations.md).

## Containers

```bash
podman compose -f podman-compose.yml up --build
podman compose -f podman-compose.yml exec -e SEED_DEMO=1 api bun run db:seed
```

The API container applies migrations on start. `BACKEND_URL` and
`NEXT_PUBLIC_*` values are baked into the web build, so rebuilding the `web`
image is required to change them. Compose defaults are local-dev only.

## Documentation

| Guide | Contents |
|---|---|
| [01-architecture.md](docs/01-architecture.md) | Product summary, repository layout, stack, key concepts |
| [02-backend.md](docs/02-backend.md) | Env reference, auth/OAuth, DB schema and migrations, API reference |
| [03-ai.md](docs/03-ai.md) | Provider chain and fallback rules, audio pipeline, local llama.cpp/Whisper setup |
| [04-frontend.md](docs/04-frontend.md) | Routes, data/offline behavior, service worker, map, i18n, accessibility |
| [05-operations.md](docs/05-operations.md) | Containers, deployment, scripts, CI, demo walkthrough, status, release checklist |

AI and OAuth are optional and work without extra setup beyond the deterministic
fallback / password login. For their configuration, read
[03-ai.md](docs/03-ai.md) and [02-backend.md](docs/02-backend.md).
