# CampBridge — Architecture & Orientation

What this covers: the product, repository map, stack, and cross-cutting concepts you need before touching code. Read this first, then jump to the area-specific doc linked below.

## Product summary

CampBridge is a volunteer coordination web app for field teams in a Rohingya refugee camp in Bangladesh (CSE 327 project). It helps volunteers and team leads:

- capture community cases (manual, Bangla text, or voice audio) and triage them with optional AI assistance;
- track case status, assignment, notes, attachments, contact follow-ups, and a timeline;
- submit confidential safety reports with anonymization and lead-managed follow-up checklists;
- browse referral/service points on a map, including offline-cached data;
- keep working offline for case create/update/contact actions and replay safely on reconnect;
- operate in English or Bangla (full UI dictionary for both locales).

Two roles exist: **volunteer** and **team_lead**. Every authenticated API route enforces role/ownership on the backend; the frontend is not the security boundary.

## Document map (read-first)

| Document | Read when you need… |
|---|---|
| [02-backend.md](02-backend.md) | Backend startup pipeline, env vars, auth/session/OAuth, rate limits, schema/migrations/seed, full HTTP API reference, shared validation, backend tests |
| [03-ai.md](03-ai.md) | AI endpoints, provider tier chain/cooldown/modes, feature flows, prompt/output safety, audio + Whisper pipeline, anonymizer, local llama.cpp/whisper setup, AI tests |
| [04-frontend.md](04-frontend.md) | Next.js routes/pages, client data/auth conventions, offline Dexie queue/replay, service worker/PWA/tile cache, map, voice capture, i18n, accessibility, frontend tests |
| [05-operations.md](05-operations.md) | Compose topology, container images, local dev/`dev.sh`, consolidated env, mise/local AI ops, scripts, CI, demo walkthrough, status, release proof/checklist, runbooks |

Other repo entry points: root [`README.md`](../README.md) (setup/OAuth/AI overview; note it still links to removed pre-consolidation doc filenames), [`.env.example`](../.env.example), [`podman-compose.yml`](../podman-compose.yml), [`mise.toml`](../mise.toml), [`packages/shared`](../packages/shared), and `apps/backend/src/db/schema.ts` (DB source of truth).

## Repository layout

```
campbridge/                      Bun workspace root (packageManager bun@1.4.5)
├── apps/
│   ├── backend/                 Elysia HTTP API + Drizzle/Postgres
│   │   ├── src/
│   │   │   ├── index.ts         calls assertProductionSecrets(), assertAiConfig(), app.listen(env.port)
│   │   │   ├── app.ts           CORS, CSRF Origin check, auth derive, forced-reset gate, error handler, routes
│   │   │   ├── env.ts           env parsing/validation, production/AI assertions
│   │   │   ├── routes/          11 modules: auth, oauth, health, cases, case-attachments,
│   │   │   │                    dashboard, safety, service-points, users, audit-logs, ai
│   │   │   ├── services/        case, safety, user, auth, service-point, dashboard,
│   │   │   │                    audit, case-attachments; services/ai/*
│   │   │   ├── db/              schema.ts, client.ts, migrate.ts, seed.ts
│   │   │   ├── middleware/      auth.ts (session→user), role.ts (requireUser/requireRole)
│   │   │   ├── plugins/         rate-limit.ts, rate-limit-key.ts
│   │   │   ├── utils/           session, password, errors, normalize
│   │   │   └── contracts/       contract-drift.test.ts
│   │   ├── drizzle/             0000–0009 SQL + meta/{_journal.json, 0000–0003, 0009 snapshots}
│   │   ├── tests/               http/*.test.ts, db/integration.test.ts, http/helpers.ts
│   │   ├── drizzle.config.ts
│   │   └── Containerfile
│   └── frontend/                Next.js 16 App Router client
│       ├── app/                 (auth)/login|register, (app)/dashboard|cases|safety|map|settings,
│       │                        offline/page.tsx, layout.tsx, page.tsx, globals.css
│       ├── components/          app-shell, app-nav, map/*, ui/*, states, badges, dialog, theme
│       ├── lib/                 api.ts, auth.tsx, providers.tsx, offline.ts, i18n.tsx, voice.ts,
│       │                        notifications.ts
│       ├── public/              sw.js, manifest.webmanifest, icon.svg
│       ├── tests/               5 test files (i18n-helpers, offline-id, proxy, schemas, voice)
│       ├── proxy.ts             cookie-presence route guard (Next proxy, not middleware)
│       ├── next.config.ts       standalone output, /api rewrite, 300s proxyTimeout
│       └── Containerfile
├── packages/shared/             @campbridge/shared: enums, types, Zod schemas (source TS, no build)
├── scripts/                     smoke.sh, e2e-release.mjs, backup-db.sh, restore-db.sh
├── .github/workflows/verify.yml CI: verify + containers jobs
├── docs/                        5 consolidated guides + screenshots/ for README captures
├── dev.sh                       local launcher (podman db + migrate/seed + backend + frontend)
├── podman-compose.yml           db/api/web stack
├── mise.toml                    llama.cpp / whisper.cpp / ffmpeg pins + local AI tasks
├── .env.example
└── package.json                 root scripts: backend:dev, frontend:dev, db:*, verify, smoke, e2e:api
```

## Stack & versions

| Area | Key choices |
|---|---|
| Runtime | Bun 1.4.5 (`packageManager`), TypeScript strict, Bun workspace (`apps/*`, `packages/*`); root `campbridge@0.1.0`, backend `1.0.50`, frontend `0.0.1` |
| Backend | Elysia 1.4.30, `@elysiajs/cors` 1.4.3, `@elysiajs/cookie`, Drizzle ORM 0.40.1, `postgres` (postgres.js 3.4.9), `bcryptjs` 2.4.3, `openid-client` 6.9.1, Zod 3.25.76 |
| Database | PostgreSQL 16 (`postgres:16.4-alpine` in compose; `postgres:16` CI service); 11 tables, 10 migrations |
| Frontend | Next.js 16.4.6 App Router, React 19.3.1, Tailwind CSS 4, shadcn/Base UI (`@base-ui/react`), TanStack Query 5.105, React Hook Form 7.91 + `@hookform/resolvers`, Dexie 4.4.7, Leaflet 1.9.4 + react-leaflet 5.0.0, Phosphor icons, next-themes, Zod 3.25.76 |
| Shared | `@campbridge/shared`: TS enums, inferred types, Zod schemas; consumed as workspace source (`transpilePackages` on frontend) |
| AI (optional) | Any OpenAI-compatible `/chat/completions` endpoint (cloud, audio-capable) → optional local llama.cpp text tier (`AI_LOCAL_*`) → deterministic fallback; optional local whisper.cpp (`WHISPER_BASE_URL`) for Bangla STT |
| Containers | Podman/Docker compose: `db` (`postgres:16.4-alpine`), `api` (`oven/bun:1.4.5`, runs `bun db:migrate && bun src/index.ts`, includes `ffmpeg`), `web` (build `oven/bun:1.4.5`, run `node:20.18.1-slim`, Next standalone) |
| Local AI tooling | `mise` tasks pin `ggml-org/llama.cpp = b13361`, `ggml-org/whisper.cpp = b4938`, `ffmpeg = 9.1.0` |

## Key concepts

### Roles and visibility

| Capability | Volunteer | Team lead |
|---|---|---|
| Cases list/read | Only cases created by or assigned to them (`createdBy = user OR assignedTo = user`) | All cases; `scope=mine` narrows to created/assigned |
| Case update | Only if creator (assignee can read, note, attach, mark contacted, but cannot PATCH) | Any case; only lead may set `assignedTo` |
| Case export | `mode=redacted` only (scoped to visibility) | Redacted + `mode=full` |
| Safety reports | Only created/assigned; `originalDescription` only for own report when `storeOriginal=true` | All reports, lead-only PATCH, **never** receives `originalDescription`/`storeOriginal` |
| Service points | Read active points; `includeInactive=true` ignored | Read all incl. inactive, create/update/soft-delete |
| Users admin | None | List users/volunteers, role change, disable/enable, temp password, revoke sessions/revoke all |
| Audit logs | None | `GET /api/audit-logs` |
| AI endpoints | Allowed (per-user rate limit) | Allowed |

Public registration always creates `volunteer`; role escalation is lead-only via `/api/users/:id/role`. Last active team lead cannot be demoted/disabled.

### Auth and sessions (summary — details in [02-backend.md](02-backend.md))

- Stateless HMAC-SHA256 signed cookie: `<userId>.<expiresAtMs>.<sessionVersion>.<signature>`, verified on every request against the DB row; `users.session_version` mismatch or `is_disabled` rejects the session. Cookie is `HttpOnly; SameSite=Lax; Path=/; Max-Age=<SESSION_TTL_HOURS>` plus `Secure` only when `NODE_ENV=production`.
- Logout, password reset, disable, and admin revoke increment `sessionVersion`, revoking all sessions. `POST /api/auth/logout` is idempotent and always clears the cookie (breaks stale-cookie redirect loops).
- `mustResetPassword` globally blocks all API routes except health/ready, `/auth/me`, Google/Facebook OAuth start/callback, logout, and reset-password (see known gap re: GitHub in backend doc).
- OAuth (Google/Facebook/GitHub) is backend-owned with signed 10-minute pending cookies, state/PKCE/nonce, 10s provider fetch timeouts, and strict account-link rules.
- CSRF: unsafe methods reject a present `Origin` header that is neither the request origin nor `CORS_ORIGIN`; requests without `Origin` are allowed. CORS uses `CORS_ORIGIN` with credentials.
- Rate limiting uses a shared Postgres fixed-window table (15-minute buckets).

### Case lifecycle

- **Statuses** `new | in_progress | referred | resolved` — shared/schema/UI validate values, but there is no transition state machine; any valid status can be PATCHed and an event is recorded.
- **Categories** `shelter | protection | food | wash | health | other`; **urgencies** `low | medium | high | critical`; **sources** `manual | voice`; **contact channels** `phone | whatsapp | other | none`.
- **Stale** = unresolved and `updated_at` older than 72h. **Overdue contact** = unresolved with non-null `next_contact_at` in the past. Dashboard summaries expose these counts and more by role.
- **Assignment**: only a team lead sets `assignedTo`; assignee must be an existing, active `volunteer` else `INVALID_ASSIGNEE`; `null` unassigns (Zod allows `null`; see the Elysia nullable caveat in [02-backend.md](02-backend.md)).
- **Idempotency**: client-generated `clientId` is unique per `(created_by, client_id)` for cases and safety reports; replay returns the existing row (`created:false` for cases) or projection. Both POST routes return HTTP 200. This is what makes offline replay safe.
- **Timeline**: append-only `case_events` (`case_created`, `status_changed`, `case_assigned`, `case_unassigned`, `contact_updated`, `case_updated`, `note_added`, `contact_marked`).
- **Notes & attachments**: notes are plain rows with an event; attachments are files on disk under `apps/backend/data/uploads/case-attachments/<caseId>/<uuid>-<safeName>` with allowlisted extensions and server-derived MIME (max 5 MB/file, 20/case).
- **Text normalization**: search and free-text fields are NFC-normalized so Bangla nukta variants match.
- **Export**: CSV, `CASE_EXPORT_LIMIT=5000`, truncation/row-count headers, formula-injection neutralized; redacted vs full columns; export action audited.

### Safety reports and projection

- Fields: `incidentType` (`threat|harassment|other`), `anonymizedDescription`, optional `originalDescription` + `storeOriginal`, `approximateLocation`, `urgency`, status `new|acknowledged|in_progress|needs_follow_up|resolved|safe`, `assignedTo`, `needsFollowUp`, `responseChecklist` (JSON string of `{label,done}` items, max 20), `occurredAt`.
- **Projection rule** (`toView`): `originalDescription` and `storeOriginal` are stripped for leads (always), for anyone other than the creator, and whenever `storeOriginal=false`. Only the non-lead creator of a report stored with `storeOriginal=true` sees the original in API responses.
- `storeOriginal=true` requires a non-empty `originalDescription` (shared Zod refine); the route only forwards the original when `storeOriginal` is true.
- Volunteers can list/read own or assigned reports and create; only leads can PATCH status, assignee, follow-up flag, or checklist. Events (`safety_created`, `status_changed`, `assigned`, `unassigned`, `follow_up_changed`, `checklist_updated`) are recorded and readable via `/api/safety/:id/events`.

### Service points and map

- `service_points` have unique `name`, category (`cfm_desk|health_post|shelter_focal_point|wash_point|food_distribution|protection_desk|women_safe_space`), coordinates, area, opening hours, contact note, description, `is_active`.
- `DELETE /api/service-points/:id` is a **soft delete** (`is_active=false`) returning the updated row array; `includeInactive=true` is honored only for team leads.
- Frontend `/map` renders Leaflet/OSM with category filters, search, list↔marker sync, geolocation "near me" distance sort, external directions, localStorage cache fallback, and `/map/manage` for leads.

### AI provider model (summary — details in [03-ai.md](03-ai.md))

- Four features: case intake (`banglaText` / `sampleId` / `audioBase64`), triage, anonymize (regex-first with opt-in remote cleanup), follow-up suggestion. Core CRUD never depends on AI.
- Provider values: `remote`, `fallback`, `regex`, `regex+remote`, `sample`.
- `AI_PROVIDER` modes: `auto` (default; remote → deterministic fallback on failure), `remote` (startup requires complete config; runtime returns classified errors, no silent fallback), `fallback` (no remote tiers).
- Text tier chain: cloud (`AI_BASE_URL`+`AI_API_KEY`+`AI_MODEL`, audio-capable) → local (`AI_LOCAL_BASE_URL`+`AI_LOCAL_MODEL`, text-only) → deterministic keyword fallback. Any coded `AI_*` failure advances to the next tier; cloud gets a 60s in-memory cooldown when a later tier exists. Non-coded errors rethrow (500).
- Audio chain: cloud audio-capable endpoint primary when configured (OpenAI `input_audio`); on classified cloud failure falls back to local Whisper if `WHISPER_BASE_URL` is set (Whisper is primary when no cloud audio tier), then the transcript enters the normal text chain. Unsupported MIME rejected up front (`AUDIO_FORMAT_UNSUPPORTED`); if neither audio path is configured, `AUDIO_REQUIRES_AI` (400/`AI_UNAVAILABLE`) in auto mode.
- Sample fixtures `sample-1/2/3` return `provider:"sample"` without any AI config.

### Offline and i18n (summary — details in [04-frontend.md](04-frontend.md))

- Offline queues use Dexie/IndexedDB (`campbridge`), scoped by `ownerId`: case creates (`pendingCases`), case updates (`pendingUpdates`), and `mark_contacted` actions (`pendingCaseActions`), plus `failedSync`. Replay is single-flight and cross-tab locked (`navigator.locks`), relies on backend `clientId` idempotency, pauses on network/401/429/5xx, and moves permanent 4xx to `failedSync` with retry/dismiss in the app shell. Safety creation and attachments are not queued; updates are last-write-wins.
- Service worker (`campbridge-v6`, registered only in production) precaches `/offline`, uses network-first navigations, never caches `/api`, caches static assets, and best-effort caches up to 120 previously viewed OSM tiles in `campbridge-map-tiles-v2`.
- Locale is `en` or `bn`, custom dictionary in `lib/i18n.tsx` with **670 keys per locale and zero missing keys**, persisted to localStorage + `campbridge.locale` cookie (SSR `<html lang>`), with `Intl` helpers for numbers/plurals/dates.

## Local dev quickstart

```bash
bun install
cp .env.example .env
podman compose -f podman-compose.yml up -d db
bun run db:migrate
SEED_DEMO=1 bun run db:seed
# terminal 1
bun run backend:dev      # http://localhost:4000 (bun --watch src/index.ts)
# terminal 2
bun run frontend:dev     # http://localhost:3000 (next dev)
```

Or `./dev.sh` (requires podman + bun): checks ports 3000/4000, parses `.env` as data, starts `db`, waits for Postgres, runs migrate + seed (default `SEED_DEMO=1`), starts backend and frontend, waits for health, and stops everything (including the DB container; volume preserved) on exit. `./dev.sh --local-ai` also starts `llama-server` and `whisper-server` on loopback and stops both on exit.

Demo accounts (seeded only when `SEED_DEMO=1`): `volunteer@campbridge.local / demo1234` and `lead@campbridge.local / lead1234`, plus additional seeded teammates (see [05-operations.md](05-operations.md#demo-walkthrough-and-credentials)). Demo login shortcut buttons require frontend build flag `NEXT_PUBLIC_DEMO_LOGIN=true` (`dev.sh` defaults it to true; compose/Containerfile default false).

Verification commands: `bun run verify` (shared/backend/frontend typecheck, backend `bun test src`, frontend `bun test`, frontend lint); backend integration `cd apps/backend && bun run test:integration` (needs Postgres test DB); `bun run smoke`; `bun run e2e:api`. See [05-operations.md](05-operations.md) for prerequisites and details.

## External boundaries and design invariants

- **Postgres** holds all app state except attachment bytes (filesystem / `api_uploads` volume) and rate limits (Postgres table, shared across replicas).
- **Uploads**: local disk only; SQL backup scripts do **not** include attachment files. `api_uploads` volume must be backed up separately.
- **AI/Whisper** are optional external HTTP services; only configured when env vars are set. Cloud configured ⇒ audio/text may leave the server (privacy tradeoff documented in [03-ai.md](03-ai.md)).
- **OAuth providers** (Google/Facebook/GitHub) are optional; missing config redirects to `/login?error=oauth_not_configured`.
- **Security boundary** is the API, not Next `proxy.ts` (which deliberately only checks cookie presence).
- **No DB CHECK constraints on enum columns**: shared Zod enums + contract-drift tests keep enum values aligned; adding a new value requires updating enums, schemas, and (if persisted) schema/migrations.
- **API error shape** is always `{ "error": { "message", "code", "field"?, "issueCode"? } }`. Validation errors map Elysia TypeBox issues to Zod-style issue codes for frontend localization.
