# CampBridge — Backend Reference

What this covers: backend startup pipeline, full env reference, auth/session/password policy, OAuth, rate limiting, database schema/migrations/seed (incl. journal recovery), the exhaustive `/api` route reference, shared contracts, and backend tests. Read when implementing or debugging the API, schema, or auth flows.

Source of truth: `apps/backend/src/*`, `packages/shared/src/*`, `apps/backend/drizzle/*`.

## Startup and global pipeline

`src/index.ts` imports the app and env, then calls `assertProductionSecrets()` and `assertAiConfig()` before `app.listen(env.port)` (`PORT`, default 4000). A failing assertion exits at boot.

`src/app.ts` builds one Elysia instance in this order:

1. **CORS** (`@elysiajs/cors`): `origin: env.corsOrigin`, `credentials: true`, `allowedHeaders: ["content-type", "authorization"]`.
2. **Origin-based CSRF check** (`onRequest`): for `POST/PATCH/PUT/DELETE`, if an `Origin` header is present it must equal the request's own origin or `env.corsOrigin`; otherwise throws `AppError("CSRF_REJECTED")` (403 `CSRF_REJECTED`). Requests with no `Origin` (curl, server-to-server) are allowed. There is no CSRF token.
3. **Auth derive** (`authContext`, global): uses `@elysiajs/cookie`, reads `AUTH_COOKIE_NAME`, verifies the signed session token, loads the user, rejects missing rows, `sessionVersion` mismatch, or `isDisabled`, and exposes `{id,name,email,role,mustResetPassword}` as `user` on every route.
4. **Forced-reset gate** (`onBeforeHandle`): if `user.mustResetPassword`, only allows:
   - `/api/health`, `/api/ready` (any method check is path-only here)
   - `GET /api/auth/me`
   - `GET /api/auth/oauth/google/start|callback`
   - `GET /api/auth/oauth/facebook/start|callback`
   - `POST /api/auth/logout`
   - `POST /api/auth/reset-password`

   Everything else returns 403 `{error:{code:"PASSWORD_RESET_REQUIRED"}}`. **Known gap:** GitHub OAuth start/callback are not in the allowlist, so a forced-reset user cannot use GitHub sign-in until reset (`app.ts:47-56`).
5. **Global error handler**:
   - Elysia `VALIDATION` → 400 `VALIDATION_ERROR`; TypeBox `valueError.path` converted to dotted `field`, numeric issue type mapped to Zod-style `issueCode` (`too_small`, `too_big`, `invalid_format`, `invalid_type`, `invalid_value`).
   - `NOT_FOUND` → 404 `NOT_FOUND`; `PARSE` → 400 `PARSE_ERROR`.
   - `ZodError` → 400 `VALIDATION_ERROR` from the first issue with dotted `field` and `issueCode` (Zod issue code).
   - `AppError` → its status/code/message.
   - Plain `Error` whose `.message` equals a `KNOWN_ERRORS` key → mapped status/message with `code` equal to the message key.
   - Anything else → logs `Unhandled API error` and returns 500 `INTERNAL_ERROR`.
6. **Route modules** (all `/api`): `auth`, `oauth`, `health`, `cases` (incl. `/api/cases/:id/attachments` via separate plugin), `dashboard`, `safety`, `service-points`, `users`, `audit-logs`, `ai`.

All API errors use `{ "error": { "message": string, "code": string, "field"?: string, "issueCode"?: string } }`.

`KNOWN_ERRORS` (`utils/errors.ts`) and statuses:

| Code | HTTP | Default message |
|---|---|---|
| `UNAUTHORIZED` | 401 | Authentication required |
| `FORBIDDEN` | 403 | Insufficient permissions |
| `INVALID_CREDENTIALS` | 401 | Invalid credentials |
| `INVALID_ASSIGNEE` | 400 | Assignee must be a volunteer |
| `NOT_FOUND` | 404 | Not found |
| `CSRF_REJECTED` | 403 | Cross-site request rejected |
| `EMAIL_ALREADY_EXISTS` | 409 | Email is already registered |
| `CASE_CONFLICT` | 409 | Case could not be created due to a conflict |
| `SAFETY_REPORT_CONFLICT` | 409 | Safety report could not be created due to a conflict |
| `ATTACHMENT_NOT_FOUND` | 404 | Attachment not found |
| `ATTACHMENT_INVALID_TYPE` | 400 | Attachment file type is not supported |
| `ATTACHMENT_TOO_LARGE` | 400 | Attachment is too large (max 5 MB per file) |
| `ATTACHMENT_TOO_MANY` | 400 | Too many attachments for this case |
| `ATTACHMENT_REQUIRED` | 400 | Select at least one file to upload |
| `ACCOUNT_DISABLED` | 403 | Account is disabled |
| `PASSWORD_RESET_REQUIRED` | 403 | Password reset required |
| `LAST_TEAM_LEAD` | 400 | Cannot remove or disable the last active team lead |
| `SERVICE_POINT_NAME_EXISTS` | 409 | A service point with this name already exists |

## Environment reference

All backend env is parsed in `apps/backend/src/env.ts` at import time. Trim/empty semantics noted where relevant.

| Variable | Default | Validation / behavior |
|---|---|---|
| `NODE_ENV` | `development` | `production` enables fail-closed secret assertions and adds `Secure` to session/OAuth cookies |
| `PORT` | `4000` | `Number(PORT)` |
| `CORS_ORIGIN` | `http://localhost:3000` | CORS allowed origin (credentials enabled) and CSRF allowlist value |
| `APP_BASE_URL` | `http://localhost:3000` | Trailing slashes trimmed; base for OAuth redirects, login error redirects, and `returnTo` origin check |
| `DATABASE_URL` | `postgres://campbridge:campbridge@localhost:5432/campbridge` | postgres.js connection string |
| `SESSION_SECRET` | `campbridge-development-secret` | HMAC key for session cookie + OAuth pending cookie; production requires explicit non-default ≥32 chars |
| `AUTH_COOKIE_NAME` | `campbridge_session` | Session cookie name; OAuth pending cookie is `${AUTH_COOKIE_NAME}_oauth` |
| `SESSION_TTL_HOURS` | `168` | Number; valid `1`–`720`, otherwise falls back to `168`; converted to ms |
| `TRUST_PROXY` | `false` | Case-insensitive `"true"` trusts the first `X-Forwarded-For` IP for rate-limit keys; logs a warning at startup |
| `AI_PROVIDER` | `auto` | Trim/lowercase; `""` or `auto` → `auto`; accepts `remote`, `fallback`; any other value **throws at import/startup** |
| `AI_BASE_URL` | Gemini OpenAI-compatible URL if `GEMINI_API_KEY` is set, else `""` | Trimmed, trailing `/` removed; cloud tier requires base URL + key + model |
| `AI_API_KEY` | `GEMINI_API_KEY` (trimmed) | Cloud tier API key; `Authorization: Bearer` omitted if local tier key empty |
| `AI_MODEL` | `GEMINI_MODEL` or `""` | Trimmed; cloud tier model |
| `AI_TIMEOUT_MS` | `10000` | Number; valid `1000`–`120000`, else default; accepts floats (finite) |
| `AI_LOCAL_BASE_URL` | `""` | Trimmed/trailing slash removed; with `AI_LOCAL_MODEL` forms the local text-only tier |
| `AI_LOCAL_API_KEY` | `""` | Optional bearer token for local tier |
| `AI_LOCAL_MODEL` | `""` | Required with `AI_LOCAL_BASE_URL` to enable local tier (e.g. `campbridge-local`) |
| `AI_LOCAL_TIMEOUT_MS` | `120000` | `1000`–`120000` else default |
| `WHISPER_BASE_URL` | `""` | Trimmed/trailing slash removed; non-empty enables local Whisper transcription (`{url}/inference`) |
| `GOOGLE_AUTO_LINK_EXISTING_EMAIL` | `false` | `"true"` (trim/lowercase) opts into linking a verified Google email to an existing local account |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | `""` | Google OAuth config (all three incl. redirect URI must be non-empty to be "configured") |
| `GOOGLE_REDIRECT_URI` | `http://localhost:4000/api/auth/oauth/google/callback` | Must match provider console |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` | `""` | Facebook OAuth config |
| `FACEBOOK_REDIRECT_URI` | `http://localhost:4000/api/auth/oauth/facebook/callback` | Must match provider console |
| `FACEBOOK_API_VERSION` | `v20.0` | Trimmed; empty falls back to `v20.0`; `v` prefix added if missing |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | `""` | GitHub OAuth config |
| `GITHUB_REDIRECT_URI` | `http://localhost:4000/api/auth/oauth/github/callback` | Must match provider console |
| `SEED_DEMO` | unset → `"0"` | Read only in `db/seed.ts`; only exact `"1"` runs seed |
| `POSTGRES_PASSWORD` | not read by `env` | Checked by `assertProductionSecrets()` for the demo password guard; compose couples it to the default `DATABASE_URL` |

**Production assertions** (`NODE_ENV=production` only):
- `assertProductionSecrets()`: `SESSION_SECRET` env var must be set, not one of `campbridge-development-secret`, `change_this_in_production`, `change_this`, `secret`, and at least 32 characters. If the DB hostname is not one of `localhost`, `127.0.0.1`, `::1`, `db` and `DATABASE_URL` contains `:campbridge@` or `POSTGRES_PASSWORD === "campbridge"`, startup throws.
- `assertAiConfig()`: only when `AI_PROVIDER=remote`; requires a complete cloud tier OR both `AI_LOCAL_BASE_URL` + `AI_LOCAL_MODEL`; error lists missing field names only (never values). Note: a complete local **text** tier satisfies startup even though audio still needs a cloud audio tier or Whisper.

## Auth, sessions, and passwords

### Session mechanics (`utils/session.ts`, `middleware/auth.ts`, `routes/auth.ts`)

- Token format: `<userId>.<expiresAtMs>.<sessionVersion>.<base64url HMAC-SHA256>`; HMAC input is `${userId}.${expiresAt}.${version}`; expiry and version validated; signature compared with `timingSafeEqual`.
- Cookie attributes: `AUTH_COOKIE_NAME=...; Path=/; HttpOnly; SameSite=Lax; Max-Age=<floor(sessionTtlMs/1000)>`, plus `; Secure` only when `NODE_ENV=production`.
- `getAuthenticatedUser`: rejects missing/malformed/expired/bad-signature tokens, missing user row, `sessionVersion !== token.version`, or `isDisabled`.
- `requireUser` throws `UNAUTHORIZED` (401); `requireRole(user, allowed)` throws `UNAUTHORIZED` or `FORBIDDEN` (403).
- `sessionVersion` is bumped by: logout (if valid user), self password reset, admin temp-password reset, user disable (not enable), revoke user sessions, revoke all sessions. Every bump invalidates existing cookies for that user.

### Password policy

- Hashing: bcryptjs, 10 salt rounds.
- Every **set-password** path caps password at 72 UTF-8 bytes (bcrypt truncation guard): shared `registerSchema` (`min 6`, `max 200`, ≤72 bytes); self reset schema (`min 8`, `max 200`, ≤72 bytes); admin temp password schema (`min 8`, `max 200`, ≤72 bytes); `utils/password.ts:hash()` also throws loudly >72 bytes.
- Login/compare intentionally has **no** 72-byte guard so legacy accounts still verify.
- Email normalization: trim + lowercase; lookups use `lower(email)`. Name is NFC-normalized on register. Registration always forces `role: "volunteer"` (any submitted role is ignored). Duplicate email / unique violation → `EMAIL_ALREADY_EXISTS` 409.
- Login requires a non-null `passwordHash` and bcrypt match (OAuth-created users have `password_hash = NULL`, so password login yields `INVALID_CREDENTIALS`); disabled check happens after credential check → `ACCOUNT_DISABLED` 403.
- Self reset (`resetOwnPassword`): requires `currentPassword` only when the account has a password hash AND `mustResetPassword` is false; forced reset and first password for an OAuth-only user skip the current-password requirement. Always sets new hash, clears `mustResetPassword`, sets `passwordResetAt`, increments `sessionVersion`, and the route reissues a fresh cookie for the caller + audit `user.password_reset_completed`.
- Admin temp password sets `mustResetPassword=true`, `passwordResetAt`, increments `sessionVersion`; user must change it on next login/session.

### Auth endpoints (`/api/auth`)

| Method & path | Auth / rate limit | Request | Response / errors |
|---|---|---|---|
| `POST /api/auth/register` | Public; IP `authRateLimit` (10/15m) | `{name, email, password}` TypeBox `t.String`; Zod `registerSchema` (email valid, password 6–200 chars ≤72 bytes; optional `role` ignored) | `{user:{id,name,email,role:"volunteer"}}`; 400 `VALIDATION_ERROR`, 409 `EMAIL_ALREADY_EXISTS`, 429 `RATE_LIMITED` |
| `POST /api/auth/login` | Public; IP `authRateLimit` + account `authAccountRateLimit` | `{email, password}` | `{user:{id,name,email,role,mustResetPassword}}` + `Set-Cookie`; 400 validation, 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_DISABLED`, 429 |
| `POST /api/auth/logout` | No auth required; intentionally idempotent | none | If cookie belongs to a valid user: increments `sessionVersion`; always sets expired cookie (`Max-Age=0`); `{ok:true}` |
| `POST /api/auth/reset-password` | Auth required; `resetPasswordRateLimit` (separate IP bucket) + `authAccountRateLimit` | `{password}` (8–200 chars, ≤72 bytes), optional `{currentPassword}` (1–200) | `{ok:true}` + fresh session cookie (or `{ok:false}` if user row vanished); 401 `INVALID_CREDENTIALS` if current password required and wrong; 400 validation; 429; audit `user.password_reset_completed` |
| `GET /api/auth/me` | Optional auth (cookie read directly) | none | Always HTTP 200: `{user:{id,name,email,role,mustResetPassword} \| null}` |

### Admin user endpoints

All routes under `/api/users` require auth and `team_lead`.

| Method & path | Request | Response / errors |
|---|---|---|
| `GET /api/users/volunteers` | none | Array `{id,name}` of active (`isDisabled=false`) volunteers ordered by name |
| `GET /api/users` | none | Array `{id,name,email,role,isDisabled,mustResetPassword,sessionVersion,createdAt}` ordered by name |
| `PATCH /api/users/:id/role` | `{role:"volunteer"\|"team_lead"}` | Updated managed user row. Self-demotion → 400 `VALIDATION_ERROR`; missing user 404; last active team lead demotion → 400 `LAST_TEAM_LEAD`. Runs in transaction with `pg_advisory_xact_lock(918273645)`. Audit `user.role_changed` |
| `PATCH /api/users/:id/disabled` | `{disabled: boolean}` | Updated managed user row. Self-disable → 400; last active lead guard; disabling increments `sessionVersion`; audit `user.disabled` / `user.enabled` |
| `POST /api/users/:id/reset-password` | `{password}` 8–200 chars ≤72 bytes | `{ok:true,user}`; sets hash + `mustResetPassword=true` + `passwordResetAt` + bumps version; 404; audit `user.password_reset` |
| `POST /api/users/:id/revoke-sessions` | none | `{ok:true,self:boolean,sessionVersion}`; 404; audit `user.sessions_revoked` |
| `POST /api/users/revoke-all-sessions` | none | `{ok:true,count,selfIncluded:true}`; increments every user's version; audit `user.sessions_revoked_all` |

Audit actions actually written in code: `case.export`, `auth.oauth_login_success`, `auth.oauth_login_failure`, `user.password_reset_completed`, `user.role_changed`, `user.disabled`, `user.enabled`, `user.password_reset`, `user.sessions_revoked`, `user.sessions_revoked_all`. There is no generic audit middleware; attachments/notes/safety/case updates are not audit-logged.

## OAuth (Google / Facebook / GitHub)

Implemented in `routes/oauth.ts` under `/api/auth/oauth/<provider>/start|callback`. All six routes are public (no session required), use `authRateLimit`, and return 302 redirects.

### Shared flow and security

- Pending cookie `OAUTH_COOKIE = ${AUTH_COOKIE_NAME}_oauth`, TTL 10 minutes, signed HMAC payload base64url `<payload>.<sig>` holding `{provider, state, nonce, codeVerifier, returnTo, exp}`. Cookie attributes: `HttpOnly; SameSite=Lax; Path=/`, `Secure` in production. Callback **always** clears the pending cookie first (one-time use).
- Decode validation: valid provider, non-empty state/returnTo, finite future `exp`; Google also requires non-empty `nonce` and `codeVerifier`.
- `returnTo` sanitizer: must start with `/`, must not start with `//`, must not contain `\` or NUL, and resolved URL origin must equal `APP_BASE_URL` origin; otherwise `/dashboard`. Sanitized at start and again at callback redirect.
- Provider HTTP calls are bounded at 10s (`OAUTH_FETCH_TIMEOUT_MS`), including Google discovery (cached promise; reset on transient failure), token exchange, and profile/email fetches.
- Missing provider config at start → 302 to `/login?error=oauth_not_configured`. Start exceptions → `/login?error=oauth_temporarily_unavailable` and clear pending cookie.
- Callback invalid/missing/expired/bad-signature pending cookie or wrong provider → `/login?error=oauth_state_invalid`. Provider `error=access_denied` → `oauth_cancelled`; other provider error → `oauth_failed`.
- Success: sets session cookie, clears pending cookie, 302 to re-sanitized `returnTo`. Audit logs success (`auth.oauth_login_success`, details `provider`, `created`, `linked`; audit failure does not fail login) and failure (`auth.oauth_login_failure`, details `provider`, `reason`).
- Provider configs:
  - **Google**: issuer `https://accounts.google.com`, scopes `openid email profile`, `openid-client` discovery + authorization code grant with PKCE S256, state, nonce, id-token expected (`idTokenExpected: true`); uses `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI`.
  - **Facebook**: scopes `email,public_profile`; auth `https://www.facebook.com/{version}/dialog/oauth`; token POST `https://graph.facebook.com/{version}/oauth/access_token`; profile GET `{graph}/{version}/me?fields=id,name,email` with `Authorization: Bearer`; `FACEBOOK_API_VERSION` normalized with `v` prefix.
  - **GitHub**: scopes `read:user user:email`; auth `https://github.com/login/oauth/authorize`; token POST `https://github.com/login/oauth/access_token`; profile `https://api.github.com/user`; emails `https://api.github.com/user/emails`; effective email is `profile.email` if present else primary verified else first verified; it counts as verified only if in the verified emails list; requires verified email.

### Account link/create rules

All providers: existing `(provider, provider_account_id)` link logs in (updates provider email/verified/lastLogin; disabled linked user → `ACCOUNT_DISABLED`); new users are created with `role:"volunteer"`, `passwordHash:null`, `mustResetPassword:false`. Unique-violation races re-read links/users for deterministic outcomes.

| Provider | Existing local email, no link | Missing email / unverified | Auto-link |
|---|---|---|---|
| Google | Same provider same account ID → login; different Google account linked to user → `OAUTH_LINK_CONFLICT`; otherwise `OAUTH_LINK_CONFLICT` unless `GOOGLE_AUTO_LINK_EXISTING_EMAIL=true`, then inserts link | No link requires email + `email_verified=true`, else `OAUTH_EMAIL_NOT_VERIFIED` | Opt-in only (default off) |
| Facebook | Never links → `OAUTH_FACEBOOK_EMAIL_CONFLICT` (if user disabled: `ACCOUNT_DISABLED`) | No email → `OAUTH_FACEBOOK_EMAIL_REQUIRED`; stores `providerEmailVerified:false` always | Never |
| GitHub | Never links → `OAUTH_GITHUB_EMAIL_CONFLICT` | No email → `OAUTH_GITHUB_EMAIL_REQUIRED`; unverified → `OAUTH_EMAIL_NOT_VERIFIED` | Never; stores `providerEmailVerified:true` for new links |

Existing linked accounts can still log in even if the provider now returns no email/unverified email (tests cover this).

Redirect error codes (`oauthFailureCode`): `ACCOUNT_DISABLED`→`oauth_account_disabled`, `OAUTH_EMAIL_NOT_VERIFIED`→`oauth_unverified_email`, `OAUTH_LINK_CONFLICT`→`oauth_link_conflict`, `OAUTH_FACEBOOK_EMAIL_REQUIRED`/`OAUTH_GITHUB_EMAIL_REQUIRED`→`oauth_email_missing`, `OAUTH_FACEBOOK_EMAIL_CONFLICT`→`oauth_facebook_email_conflict`, `OAUTH_GITHUB_EMAIL_CONFLICT`→`oauth_github_email_conflict`, `OAUTH_CANCELLED`→`oauth_cancelled`, `OAUTH_STATE_MISMATCH`→`oauth_state_invalid`, provider-not-configured errors→`oauth_not_configured`, default/profile/credentials→`oauth_failed`. Start errors also emit `oauth_temporarily_unavailable`.

## Rate limiting

`plugins/rate-limit.ts` implements a Postgres-backed atomic fixed-window counter (`rate_limits` table) shared across API replicas:

- Default window 15 minutes; default max 10 attempts. Bucket key `${key}:${floor(now/windowMs)}`; `INSERT ... ON CONFLICT DO UPDATE count = count + 1` then select count; allowed if `count <= max`. Opportunistically deletes rows older than 2 windows with 1% probability.
- Client key: if `TRUST_PROXY=true`, first comma-separated `X-Forwarded-For` value; else `server.requestIP().address`; else `unknown:<user-agent or no-ua>`. **Risk:** direct exposure with `TRUST_PROXY=true` lets clients spoof `X-Forwarded-For`.
- Account key (`accountKey`): `acct:<lowercased trimmed body.email>` if present, else `user:<user.id>`, else client key.
- Limiters:
  - `authRateLimit`: IP, 10 / 15m (all auth + all OAuth start/callback routes).
  - `resetPasswordRateLimit`: IP, 10 / 15m, own namespace prefix `reset-password:` so bad reset attempts do not lock login/register.
  - `authAccountRateLimit`: account, 10 / 15m (login + reset-password).
  - `aiRateLimit`: user id (or IP if unset), 30 / 15m (all AI routes; excludes `/api/cases/possible-duplicates` etc.).
- Rejections: 429 `{error:{message:"Too many attempts", code:"RATE_LIMITED"}}`; AI limiter uses message `"Too many AI requests"`.

## Database schema

Defined in `apps/backend/src/db/schema.ts`; migrations in `apps/backend/drizzle/0000`–`0009`. Conventions: Drizzle camelCase properties map to snake_case columns; IDs are `uuid PRIMARY KEY DEFAULT gen_random_uuid()`; timestamps are `timestamp with time zone` (defaults `now()` unless noted). **Enum columns are plain `text`** — Drizzle `enum` metadata is TypeScript-level only; there are no SQL `CHECK` constraints. Correctness depends on shared Zod validation, services, and contract-drift tests.

### Tables

| Table | Columns / defaults / constraints | Indexes and migrations |
|---|---|---|
| `users` | `id`, `name not null`, `email not null unique` (`users_email_unique`), `password_hash` nullable (OAuth accounts null; 0000 made it NOT NULL, 0009 dropped NOT NULL), `role not null` (`volunteer\|team_lead`), `session_version int not null default 0` (0001), `is_disabled bool not null default false` (0008), `must_reset_password bool not null default false` (0008), `password_reset_at timestamptz` (0008), `created_at`, `updated_at` default now | 0000 base; 0001 session_version; 0008 columns; 0009 nullable hash |
| `cases` | `id`, `client_id text` nullable, `created_by uuid FK users.id` (no cascade), `assigned_to uuid FK users.id` (no cascade), `summary not null`, `description`, `category not null` (`shelter\|protection\|food\|wash\|health\|other`), `urgency not null` (`low\|medium\|high\|critical`), `status default 'new'` (`new\|in_progress\|referred\|resolved`), `location_name`, `latitude`, `longitude` double precision, `next_contact`, `next_contact_at` (0005), `last_contacted_at` (0005), `contact_channel` (`phone\|whatsapp\|other\|none`, 0004), `contact_value` (0004), `contact_consent bool default false` (0004), `source default 'manual'` (`manual\|voice`), `ai_assisted bool default false`, `ai_source`, `client_created_at`, `created_at`, `updated_at` | Unique `cases_created_by_client_id(created_by, client_id)`; `cases_status_idx`, `cases_urgency_idx`, `cases_assigned_to_idx`, `cases_created_by_idx`, `cases_updated_at_idx` (0007), `cases_next_contact_at_idx` (0005) |
| `case_notes` | `id`, `case_id uuid FK cases.id` (no cascade), `user_id uuid FK users.id`, `note not null`, `created_at` | `case_notes_case_id_idx` (0007) |
| `case_events` | `id`, `case_id FK cases.id ON DELETE CASCADE not null`, `actor_user_id FK users.id`, `type not null`, `message`, `details text` (JSON), `created_at` | `case_events_case_id_created_at_idx(case_id, created_at)`; added 0005 |
| `case_attachments` | `id`, `case_id FK cases.id ON DELETE CASCADE not null`, `uploaded_by FK users.id`, `original_name not null`, `mime_type not null` (server-derived), `size_bytes int not null`, `storage_path not null` (relative to upload root), `created_at` | `case_attachments_case_id_idx`; added 0004 |
| `safety_reports` | `id`, `client_id`, `created_by FK users.id` nullable, `assigned_to FK users.id` nullable (0006), `incident_type not null` (`threat\|harassment\|other`), `anonymized_description not null`, `original_description`, `store_original bool default false`, `approximate_location`, `urgency not null` (4-value), `status default 'new'` (6 values incl. `safe`), `needs_follow_up bool default false` (0006), `response_checklist text` (JSON string, 0006), `occurred_at`, `created_at`, `updated_at default now` (0006) | Unique `safety_created_by_client_id(created_by, client_id)`; `safety_reports_status_idx`, `safety_reports_created_by_idx`, `safety_reports_assigned_to_idx` (0007) |
| `safety_events` | `id`, `safety_report_id FK safety_reports.id ON DELETE CASCADE not null`, `actor_user_id FK users.id`, `type not null`, `message`, `details text`, `created_at` | `safety_events_report_id_created_at_idx(safety_report_id, created_at)`; added 0006 |
| `service_points` | `id`, `name not null`, `category text not null` (not schema-enum; validated by shared Zod), `area`, `description`, `contact_note`, `latitude not null`, `longitude not null`, `opening_hours`, `is_active bool default true`, `created_at` | Unique `service_points_name_unique(name)` (0003); `service_points_active_category_idx(is_active, category)` (0007) |
| `rate_limits` | `key text primary key` (includes bucket), `window_start timestamptz not null`, `count int not null default 0` | 0002 |
| `audit_logs` | `id`, `actor_user_id FK users.id ON DELETE SET NULL`, `action not null`, `target_type not null`, `target_id text`, `details text` (JSON), `created_at` | `audit_logs_created_at_idx`, `audit_logs_actor_user_id_idx`, `audit_logs_action_idx`; added 0008 |
| `oauth_accounts` | `id`, `user_id FK users.id ON DELETE CASCADE not null`, `provider text not null` (`google\|facebook\|github`), `provider_account_id not null`, `provider_email`, `provider_email_verified bool` nullable, `last_login_at`, `created_at`, `updated_at` | Unique `oauth_accounts_provider_account_unique(provider, provider_account_id)`, `oauth_accounts_user_provider_unique(user_id, provider)`; `oauth_accounts_user_id_idx`; added 0009 |

Shared enums (kept in sync with schemas/DB via `src/contracts/contract-drift.test.ts`): roles `volunteer|team_lead`; case categories `shelter|protection|food|wash|health|other`; case urgencies `low|medium|high|critical`; case statuses `new|in_progress|referred|resolved`; case sources `manual|voice`; safety types `threat|harassment|other`; safety statuses `new|acknowledged|in_progress|needs_follow_up|resolved|safe`; service categories `cfm_desk|health_post|shelter_focal_point|wash_point|food_distribution|protection_desk|women_safe_space`; AI provider values `remote|fallback|regex|regex+remote|sample`. `contactChannel` (`phone|whatsapp|other|none`) is defined in `schemas/case.ts` but not exported as a named enum.

### Migrations and journal

`drizzle.config.ts`: schema `./src/db/schema.ts`, out `./drizzle`, dialect `postgresql`, credentials from `env.databaseUrl`. `db:generate` runs `drizzle-kit generate`; CI regenerates and fails if `apps/backend/drizzle` changes (drift check).

| idx | File | Change | `when` in `meta/_journal.json` |
|---|---|---|---|
| 0 | `0000_large_rogue.sql` | Base tables `users`, `cases`, `case_notes`, `safety_reports`, `service_points`; FKs; unique `(created_by, client_id)` indexes | `1793364797453` |
| 1 | `0001_swift_mac_gargan.sql` | `users.session_version` | `1796274839786` |
| 2 | `0002_glossy_zodiak.sql` | `rate_limits` | `1796274979590` |
| 3 | `0003_thin_inhumans.sql` | unique `service_points_name_unique` | `1796390736356` |
| 4 | `0004_voice_intake_case_contacts.sql` | case contact columns + `case_attachments` | `1796390737356` |
| 5 | `0005_case_handover_timeline.sql` | `next_contact_at`, `last_contacted_at`, `case_events`, index | `1796390738356` |
| 6 | `0006_safety_workflow.sql` | safety `assigned_to`, `needs_follow_up`, `response_checklist`, `updated_at`, `safety_events` | `1796390838356` |
| 7 | `0007_db_integrity_indexes.sql` | `CREATE INDEX IF NOT EXISTS` for cases/notes/attachments/safety/service-points indexes | `1796390938356` |
| 8 | `0008_auth_audit.sql` | `users.is_disabled`, `must_reset_password`, `password_reset_at`, `audit_logs` | `1796391038356` |
| 9 | `0009_slow_meggan.sql` | `users.password_hash` nullable + `oauth_accounts` | `1796917830343` |

Journal version 7, dialect `postgresql`. Snapshots exist only for `0000`–`0003` and `0009`; intermediate snapshots `0004`–`0008` are absent by design/history. Fresh databases apply correctly because Drizzle runs SQL files listed in `_journal.json`. `0009_snapshot.json` reflects all 11 tables; CI enforces `drizzle-kit generate` is a no-op (not independently re-run while writing these docs).

### Migration runner and journal recovery

`src/db/migrate.ts`: opens a dedicated max-1 Postgres connection and loops up to 120 attempts (1s sleep) to acquire session-level `pg_try_advisory_lock(918273646)`; timeout throws `Timed out waiting for the migration lock (another migrator may be running)`. Runs `migrate(dbClient, { migrationsFolder: "./drizzle" })`, then unlocks/closes. The backend container runs `sh -c "bun db:migrate && exec bun src/index.ts"` so concurrent API replicas cannot race migrations.

**Known historical hazard (journal timestamp regression):** older DBs migrated before commit `ad885b9` could have journal rows for `0006`/`0007`/`0008` with regressed `when` values `1770000000006/7/8` (below idx 5's `1796390738356`), causing Drizzle's migrator to skip them. Fresh DBs use the fixed timestamps above and need nothing.

**Detection** (run on the affected DB):

```sql
SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at;
SELECT count(*) AS migration_count FROM drizzle.__drizzle_migrations; -- expect 10
SELECT to_regclass('public.safety_events') AS safety_events;          -- 0006
SELECT column_name FROM information_schema.columns
  WHERE table_name = 'users' AND column_name = 'is_disabled';         -- 0008
```

Recovery needed if count < 10, regressed timestamps exist for 0006–0008, or expected objects are missing. `0006` creates `safety_events` + safety workflow columns, `0007` creates indexes, `0008` creates `users.is_disabled`/`must_reset_password`/`password_reset_at` + `audit_logs`.

**Recovery procedure (existing affected DBs only):**

```sh
# from repo root; DATABASE_URL points at affected DB
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/backend/drizzle/0006_safety_workflow.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/backend/drizzle/0007_db_integrity_indexes.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/backend/drizzle/0008_auth_audit.sql

# Then record journal rows ONCE with verified hashes and fixed timestamps:
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO drizzle.__drizzle_migrations ("hash", "created_at") VALUES
  ('8bf26858af8dc1bed88b8fdb96c2e74721489c16d0db501fb8ccc635a38b5a57', 1796390838356), -- 0006
  ('ea5fc2f95499367f4a20775228ad6ab2718cd0b091fe136bf90e6ff3ec00d295', 1796390938356), -- 0007
  ('644438ce6b231836ec7bc5b7f04153d0a7b8ce0adec6e8f90c0226d079eddb95', 1796391038356); -- 0008
SQL
```

Hashes above were re-verified with `sha256sum` against the current SQL files. `__drizzle_migrations` has no unique constraint, so run the INSERT only once (duplicates are harmless to the max-`created_at` migrator but break the count=10 sanity check). Review SQL first; if a migration was partially applied, reconcile objects manually rather than re-running blindly. Afterwards re-run detection: count = 10, monotonic timestamps, objects exist.

### Seed (`src/db/seed.ts`)

- Guard: if `SEED_DEMO !== "1"`, logs `Demo seed skipped (set SEED_DEMO=1 to enable)`, closes DB, exits 0.
- Users (insert `onConflictDoNothing` on email, then fetch): `Demo Volunteer <volunteer@campbridge.local>` password `demo1234` role `volunteer`; `Demo Lead <lead@campbridge.local>` password `lead1234` role `team_lead`; `Nusrat Jahan <nusrat@campbridge.local>` password `lead1234` role `team_lead`; `Amina Khatun <amina@campbridge.local>` and `Rafiq Hasan <rafiq@campbridge.local>`, both password `demo1234` role `volunteer`. **Caveat:** existing users' passwords/roles are not reset by re-seeding.
- 12 service points upserted by unique `name`: the original 10 (Health Post, Tent Point A, Food Distribution Point, WASH Point, CFM Desk, Protection Desk, Mobile Health Clinic, Community Kitchen, Hygiene Promotion Point, Women and Girls Safe Space) plus Block D Health Point and Community Feedback Kiosk.
- 18 cases `seed-case-01`…`seed-case-18` across 5 users with story threads (storm/shelter, health/fever/referrals, food, WASH, protection, other), mixed statuses/urgencies/sources/AI flags, contact fields, `lastContactedAt`, and `nextContactAt` (including one overdue); relative timestamps create realistic stale/recent cases. Existing `(createdBy, clientId)` rows are updated in place; otherwise inserted.
- 25 case notes across the storyline cases; deduped by exact `(caseId, userId, note)` — changing note text in seed can insert a duplicate.
- 7 safety reports `seed-safety-01`…`07` covering all six statuses (`new`, `acknowledged`, `in_progress`, `needs_follow_up`, `resolved`, `safe`), mixed incident types/urgencies, assignments, `needsFollowUp`, two response checklists, and one stored-original volunteer report. Existing `(createdBy, clientId)` updated.
- Seed timeline events: 83 `case_events` (created/assigned/status/contact/note) and 20 `safety_events` (created/assigned/status/follow-up/checklist). Each run deletes only events with `details = {"seeded":true}` and reinserts fresh relative timestamps; user-created events are untouched.
- Prints inserted/existing counts (plus points/events totals); closes DB. Idempotent apart from the user/password/note caveats above.

## API reference

All paths below are under `/api`. Unless marked public, routes require a valid session (`UNAUTHORIZED` 401) and role/visibility checks (`FORBIDDEN` 403). Query/body validation errors return 400 `VALIDATION_ERROR`; malformed JSON returns 400 `PARSE_ERROR`; unknown routes return 404 `NOT_FOUND`. Missing records generally return 404 `NOT_FOUND`; cross-user visibility violations return 403 `FORBIDDEN`. List responses differ: cases/safety return `{items,total,page,limit}`; notes, service points, volunteers, attachments list, timeline, events, audit logs return bare arrays; attachment upload returns `{items}`.

### Health (`routes/health.ts`)

| Method & path | Auth | Response |
|---|---|---|
| `GET /api/health` | Public | `{status:"ok"}` — liveness only, does not touch DB or AI config |
| `GET /api/ready` | Public | Checks `select 1`. 200 `{status:"ok",db:"up",ai:"configured"\|"fallback",aiMode,aiMissing}` or 503 `{status:"not_ready",db:"down",ai,aiMode,aiMissing}`. `ai` is `hasRemoteConfig()` (any cloud or local text tier → `configured`), `aiMissing` from `missingAiConfigFields()`. Note local-only text config reports `configured` even though audio capability is absent. |

### Dashboard (`routes/dashboard.ts`)

`GET /api/dashboard/summary` (auth) returns `DashboardSummary` (`packages/shared/src/types.ts`), computed with case visibility `createdBy = user OR assignedTo = user` for volunteers and all cases for leads:

- Volunteer: `{role:"volunteer", highUrgencyCount, staleCaseCount, assignedToMeCount, recentCaseCount, overdueContactCount, assignedToMeUnresolvedCount}`. Counts: high/critical unresolved; stale unresolved `updated_at < now-72h`; assigned to me (all); assigned to me unresolved; recent (created within 7 days, visible); overdue contact (unresolved, `next_contact_at < now`).
- Team lead: `{role:"team_lead", highUrgencyCount, staleCaseCount, unassignedCount, recentSafetyCount, overdueContactCount, assignedToMeCount, assignedToMeUnresolvedCount}`. `unassignedCount` = unassigned cases; `recentSafetyCount` = all safety reports created within 7 days.

### Cases (`routes/cases.ts`, `services/case.service.ts`)

Static routes `/possible-duplicates` and `/export` are registered before `/:id`.

**List query schema** (`GET /api/cases` and `/export`): `scope?` `mine|team`; `status?`, `urgency?`, `category?`; `assignedTo?` `"me"` or UUID; `createdBy?` UUID; `q?` max 200 (NFC-trimmed, ILIKE on summary/description); `overdue?`/`stale?` only literal `"true"`/`"false"` (custom `queryBoolean`; avoids `Boolean("false") === true` trap); `page?` int ≥1 default 1; `limit?` int 1–100 default 20. Visibility: lead sees all unless `scope=mine` (then created/assigned); volunteer always sees only created/assigned (regardless of `scope=team`). Ordering: `updatedAt desc`; each item includes `assigneeName` from left join. Response `{items,total,page,limit}`.

| Method & path | Body / query | Behavior & response |
|---|---|---|
| `GET /api/cases` | above query | `{items,total,page,limit}`; rows are all case columns + `assigneeName` |
| `POST /api/cases` | Elysia `createCaseT`; Zod `createCaseSchema`: `clientId? ≤100`, `summary 1–2000`, `description? ≤10000`, `category`, `urgency`, optional `status`, `locationName? ≤200`, `latitude? -90..90`, `longitude? -180..180`, `nextContact? ≤200`, `nextContactAt?` ISO datetime, `contactChannel?`, `contactValue? ≤200`, `contactConsent?`, `source? manual\|voice`, `aiAssisted?`, `aiSource? ≤50`, `clientCreatedAt?` ISO datetime | If `clientId` already exists for this creator, returns `{case, created:false}` (existing case row; note no `assigneeName` on this path). Insert `onConflictDoNothing` on `(createdBy, clientId)`; race loser re-reads existing or throws 409 `CASE_CONFLICT`. NFC-normalizes text; records `case_created` event; returns `{case, created:true}` HTTP **200** |
| `GET /api/cases/possible-duplicates` | query `summary? ≤2000`, `contactValue? ≤200`, `latitude?`/`longitude?` coerced bounded | Advisory check against the caller's last 30 created cases; matches normalized contact equality, coordinates within 200m (haversine), or summary similarity (exact, substring when length≥12, or token overlap ≥3 with ratio ≥0.6 over tokens length≥3 capped at 24). Empty criteria → `{items:[]}`. Returns `{items}` max 5 |
| `GET /api/cases/export` | case filters + `mode? redacted\|full` default `redacted` | `full` requires `team_lead` else 403 `FORBIDDEN`. Fetches up to `CASE_EXPORT_LIMIT=5000` +1 to detect truncation. Returns CSV `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="campbridge-cases-{redacted\|full}-YYYY-MM-DD.csv"`, headers `x-export-truncated`, `x-export-row-count`. Writes audit `case.export` (`mode`, `rowCount`, `truncated`, filters; `q` recorded as `[redacted]`; user IDs reduced to `"user"`). CSV escape: strings starting `= + - @ \t \r` prefixed with `'`; quotes fields containing `" , \n \r`. Redacted header: `id,category,urgency,status,assignedTo,createdBy,createdAt,updatedAt,source,aiAssisted`. Full adds: `summary,description,locationName,latitude,longitude,nextContact,nextContactAt,lastContactedAt,contactChannel,contactValue,contactConsent,assigneeName` (in header position before `assignedTo`) |
| `GET /api/cases/:id` | UUID param | Row + `assigneeName`; 404 if missing; 403 if volunteer neither creator nor assignee |
| `PATCH /api/cases/:id` | Elysia `updateCaseT`; Zod `updateCaseSchema`: optional `summary 1–2000`, `description≤10000`, `category`, `urgency`, `status`, `locationName≤200`, `latitude`, `longitude`, `nextContact≤200`, `nextContactAt` datetime **or null**, `contactChannel`, `contactValue`, `contactConsent`, `assignedTo` UUID **or null**; server-managed fields (`clientId`, `createdBy`, `source`, `aiSource`, `clientCreatedAt`) excluded | Visibility via `getCase`; volunteer may PATCH only if creator (assignee gets 403). Only lead may send `assignedTo`; non-null assignee must be existing active volunteer else 400 `INVALID_ASSIGNEE`; null unassigns. Updates `updatedAt`; event diffs for `status_changed`, `case_assigned`/`case_unassigned`, `contact_updated`, `case_updated`. Returns updated row + `assigneeName`; 404 missing. **Known risk:** Elysia's `updateCaseT` declares `assignedTo: t.Optional(t.String())` without `Nullable`, while Zod/frontend use `null` to unassign — whether Elysia rejects JSON `null` before Zod should be tested before relying on unassign through this endpoint |
| `POST /api/cases/:id/mark-contacted` | no body | Visibility via `getCase` (creator/assignee/lead allowed). Sets `lastContactedAt=now`, `nextContactAt=null`, `updatedAt=now`; records `contact_marked`; returns updated row + `assigneeName`; 404 |
| `GET /api/cases/:id/timeline` | UUID param | Visibility via `getCase`; array of events joined `actorName`, `details` JSON-parsed (or raw string on parse failure), ordered `createdAt desc`; 404/403 |
| `POST /api/cases/:id/notes` | `{note}` string 1–5000 (Elysia TypeBox) | Visibility via `getCase`; inserts note + `note_added` event; returns inserted note row |
| `GET /api/cases/:id/notes` | UUID param | Visibility via `getCase`; array `{note,createdAt,userName,userId}` ordered `createdAt desc` |

### Case attachments (`routes/case-attachments.ts`, `services/case-attachments.service.ts`)

Prefix `/api/cases/:id/attachments`; every route requires auth + UUID params + case access via `getCase` (404 `NOT_FOUND`/403 `FORBIDDEN`). Upload root: `apps/backend/data/uploads/case-attachments` (compose volume `api_uploads`), stored as `<caseId>/<uuid>-<safeOriginalName>`.

- Validation: `safeName` takes basename, replaces non `[A-Za-z0-9._-]` runs with `-`, collapses hyphens, trims edge hyphens, max 120 chars, fallback `attachment`. Allowlisted extensions mapped to authoritative MIME:
  `.jpg .jpeg → image/jpeg`, `.png → image/png`, `.webp → image/webp`, `.gif → image/gif`, `.pdf → application/pdf`, `.txt → text/plain`, `.csv → text/csv`, `.doc → application/msword`, `.docx → application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `.xls → application/vnd.ms-excel`, `.xlsx → application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`.
  Client MIME (params stripped, lowercased) must equal expected or be `application/octet-stream`; stored MIME is always derived server-side. Limits: `MAX_ATTACHMENT_BYTES = 5*1024*1024`, `MAX_ATTACHMENTS_PER_CASE = 20`. All files validated before any write; upload runs in a DB transaction with `pg_advisory_xact_lock(hashtext(caseId))`; files written before inserts, and all files written by the request are unlinked on error (files are not transactional). Count check is existing + batch ≤ 20.

| Method & path | Body | Response / errors |
|---|---|---|
| `GET /api/cases/:id/attachments` | — | Bare array of public rows `{id,caseId,uploadedBy,originalName,mimeType,sizeBytes,createdAt}` ordered `createdAt desc`; no `storagePath` |
| `POST /api/cases/:id/attachments` | multipart: `files` (File or array) and/or `file` (File or array) | No File → 400 `ATTACHMENT_REQUIRED`; invalid ext/MIME mismatch → 400 `ATTACHMENT_INVALID_TYPE`; >5 MB → 400 `ATTACHMENT_TOO_LARGE`; would exceed 20 → 400 `ATTACHMENT_TOO_MANY`; success `{items: publicRows[]}` |
| `GET /api/cases/:id/attachments/:attachmentId` | — | Lookup scoped to case/id else 404 `ATTACHMENT_NOT_FOUND`; path-traversal guard (`resolved.startsWith(root+sep)`) and file-exists check else 404; sets `content-type` stored MIME or `application/octet-stream`, `x-content-type-options: nosniff`, `content-disposition: attachment; filename="ascii"; filename*=UTF-8''...` (RFC 5987); returns file bytes |
| `DELETE /api/cases/:id/attachments/:attachmentId` | — | Lookup/path guard else 404 `ATTACHMENT_NOT_FOUND`; deletes DB row then best-effort unlinks file (errors ignored); returns `{ok:true,id}` |

### Safety (`routes/safety.ts`, `services/safety.ts`)

Visibility mirrors cases: lead sees all; volunteer sees reports they created or are assigned to. Updates are lead-only. All responses pass through `toView` (strips `originalDescription` + `storeOriginal` unless caller is the non-lead creator and `storeOriginal=true`).

| Method & path | Body / query | Behavior & response |
|---|---|---|
| `GET /api/safety` | query `status?` (6-value enum), `urgency?` (4-value), `page? ≥1`, `limit? 1–100` (defaults 20) | `{items,total,page,limit}`, ordered `createdAt desc`, projected |
| `POST /api/safety` | Elysia `createSafetyT`; Zod `createSafetySchema`: `clientId? ≤100`, `incidentType`, `anonymizedDescription 1–10000`, `originalDescription? ≤20000`, `storeOriginal?`, `approximateLocation? ≤200`, `urgency`, `occurredAt?` ISO datetime; refine requires non-empty trimmed original when `storeOriginal=true` | Route forwards `originalDescription` only when `storeOriginal` truthy; converts `occurredAt` to Date; NFC-normalizes description/location; idempotent on `(createdBy, clientId)` returning existing projected report; race loser re-reads or throws 409 `SAFETY_REPORT_CONFLICT`; records `safety_created` on insert; returns projected report (HTTP 200) |
| `GET /api/safety/:id` | UUID param | 404 `NOT_FOUND`; 403 if volunteer neither creator nor assignee; projected report |
| `GET /api/safety/:id/events` | UUID param | Visibility via `getSafetyReport`; 404 if missing; array of events joined `actorName`, `details` parsed, ordered `createdAt desc` |
| `PATCH /api/safety/:id` | Elysia `t.Any()` then Zod `updateSafetySchema`: optional `status`, `assignedTo` UUID or null, `needsFollowUp` bool, `responseChecklist` array of `{label:1–200, done:boolean}` max 20; refine requires at least one field | Lead-only else 403 `FORBIDDEN`; 404 if missing; non-null changed assignee must be existing active volunteer else 400 `INVALID_ASSIGNEE`; updates fields + `updatedAt`; stores checklist as JSON string; records `status_changed`, `assigned`/`unassigned`, `follow_up_changed`, `checklist_updated` events when changed; returns projected report |

### Service points (`routes/service-points.ts`, `services/service-point.service.ts`)

| Method & path | Auth | Body / query | Response / errors |
|---|---|---|---|
| `GET /api/service-points` | Auth | query `category?`, `includeInactive?`; inactive included only when `includeInactive === "true"` **and** user is `team_lead` | Bare array ordered by name; active-only by default |
| `POST /api/service-points` | `team_lead` | Elysia `pointBody`; Zod `createServicePointSchema`: `name` min 1, `category` in `SERVICE_CATEGORIES`, `latitude -90..90`, `longitude -180..180`, optional `area`, `description`, `contactNote`, `openingHours` | Array with inserted row (`.returning()`); duplicate name → 409 `SERVICE_POINT_NAME_EXISTS` (unique violation mapped) |
| `PATCH /api/service-points/:id` | `team_lead` | UUID param; `pointBody`; Zod `updateServicePointSchema` = partial create fields + `isActive?`, refine at least one field | Array with updated row; duplicate name 409; missing 404 `NOT_FOUND` |
| `DELETE /api/service-points/:id` | `team_lead` | UUID param (validated by `pointParamsSchema`); no request body | Soft delete: sets `is_active=false` and returns array with updated row; missing 404 |

### Users and audit logs

See [Admin user endpoints](#admin-user-endpoints). `GET /api/audit-logs` (auth `team_lead`; query `limit?` int 1–200 default 100) returns array `{id,actorUserId,actorName,actorEmail,action,targetType,targetId,details(parsed JSON or null),createdAt}` ordered `createdAt desc`.

### AI routes (summary — full detail in [03-ai.md](03-ai.md))

All require auth and use `aiRateLimit` (per user 30/15m) and accept Elysia `aiBodyT` with optional `banglaText,sampleId,audioBase64,audioMimeType,text,summary,category,useAi`; each route parses its own shared Zod schema.

| Method & path | Zod input | Response | Errors (beyond validation 400) |
|---|---|---|---|
| `POST /api/ai/case-intake` | `caseIntakeSchema`: `banglaText? trim max 4000`, `audioBase64? max 700000`, `audioMimeType? max 100`, `sampleId? max 50`; refine requires `audioMimeType` when `audioBase64` given without `banglaText`/`sampleId` | `{englishSummary, category, urgency, nextContact, originalText, provider}` | 400 `VALIDATION_ERROR` (`SAMPLE_NOT_FOUND`, `TEXT_REQUIRED`), 400 `AI_UNAVAILABLE` (`AUDIO_REQUIRES_AI`), 400 `AUDIO_FORMAT_UNSUPPORTED`, 408 `TIMEOUT` (`AUDIO_TIMEOUT`), 429 `RATE_LIMITED` (`AUDIO_RATE_LIMITED`), 502 `NETWORK_ERROR` (`AUDIO_NETWORK_ERROR`), 502 `AUDIO_TRANSCRIPTION_FAILED`, plus `mapAiError` 503/502/429/408/502/502 codes below |
| `POST /api/ai/triage` | `triageSchema`: `{text}` trim 1–4000 | `{category, urgency, nextContact, provider}` | `mapAiError` codes |
| `POST /api/ai/anonymize` | `anonymizeSchema`: `{text}` trim 1–20000, `useAi? bool` | `{anonymizedText, redactionCount, provider}` (`regex` or `regex+remote`) | `mapAiError` codes |
| `POST /api/ai/follow-up` | `followUpSchema`: `summary?` trim 1–4000, `category?` trim max 50 | `{suggestion, provider}`; no basis returns fixed suggestion with `provider:"fallback"` | `mapAiError` codes |

`mapAiError` maps service error messages to HTTP: `AI_NOT_CONFIGURED`→503 `AI_NOT_CONFIGURED`; `AI_PROVIDER_AUTH_FAILED`→502; `AI_RATE_LIMITED`→429 `RATE_LIMITED`; `AI_TIMEOUT`→408 `TIMEOUT`; `AI_NETWORK_ERROR`→502 `NETWORK_ERROR`; `AI_UPSTREAM_ERROR`→502; `AI_BAD_RESPONSE`→502. Unrecognized errors rethrow to global 500.

## Shared contracts and validation (`packages/shared`)

`@campbridge/shared` is source TS exported via workspace; imports: `enums` (`ROLES`, `CASE_CATEGORIES`, `CASE_URGENCIES`, `CASE_STATUSES`, `CASE_SOURCES`, `SAFETY_TYPES`, `SAFETY_STATUSES`, `SERVICE_CATEGORIES`, `AI_PROVIDERS`), `types.ts` (`RegisterInput`, `CreateCaseInput`, `UpdateCaseInput`, `CreateSafetyInput`, `UpdateSafetyInput`, `CreateServicePointInput`, `UpdateServicePointInput`, `SafetyRecord`, `DashboardSummary`, `CaseEventRecord`, `ServicePointRecord`), and Zod schemas.

Schema limits and rules:

- `registerSchema`: `name` string, `email` email, `password` 6–200 chars and ≤72 UTF-8 bytes (manual codepoint byte counter), optional `role` enum (backend ignores and forces volunteer).
- `loginSchema`: `email` email, `password` string.
- `createCaseSchema` / `updateCaseSchema`: see Cases; `status` enum, coordinates bounded, datetimes require ISO `z.string().datetime()`; `updateCaseSchema` additionally allows `nextContactAt: null` and `assignedTo: uuid | null`; shared schema does not restrict status transitions.
- `createSafetySchema`: see Safety; `.refine` enforces original description when `storeOriginal=true`.
- `updateSafetySchema`: optional fields + `.refine` at least one key; note the refine operates on `Object.keys(v)`, so `{assignedTo: undefined}` passes but updates nothing.
- `createServicePointSchema` / `updateServicePointSchema`: category from `SERVICE_CATEGORIES` keys; update allows `isActive` and requires at least one field.
- `ai.ts`: `caseIntakeSchema`, `triageSchema`, `anonymizeSchema`, `followUpSchema` (above); `common.ts`: `paginationSchema`, `errorSchema`.

Gotchas:
- **NFC normalization** (`utils/normalize.ts`): `normalizeNFC` on required strings, `normalizeOptionalNFC` for optional fields, `normalizeSearchTerm` (NFC + trim + empty→undefined) for `q`; applied in case create/update, safety create, auth name. Intended so Bangla decomposed/composed forms match.
- **Elysia TypeBox vs Zod**: Elysia validates route bodies/queries first with TypeBox (`t.Object`), then routes parse with Zod. Numeric query params use `t.Numeric()`; absent/empty values can behave differently between the two layers (e.g. `limit=` may fail TypeBox numeric). The `assignedTo:null` mismatch noted under PATCH `/api/cases/:id` is the main known divergence.
- **Contract drift test** (`src/contracts/contract-drift.test.ts`): asserts safety incident types match shared enum + Zod + DB enum metadata, safety statuses match shared enum + both schemas + DB, service categories match shared enum, case enums match shared contracts, roles stable. It does **not** enforce SQL constraints because none exist.

## Backend tests

Commands:
- `cd apps/backend && bun run typecheck` (tsc --noEmit)
- `cd apps/backend && bun test src` (unit/contract/plugin/AI tests; no DB needed)
- `cd apps/backend && bun run test:integration` sets `DATABASE_URL` from `TEST_DATABASE_URL` (default `postgres://campbridge:campbridge@localhost:5432/campbridge_test`) and runs `bun test --max-concurrency=1 tests` (requires Postgres; apply migrations first, e.g. `DATABASE_URL=... bun run db:migrate`).

Declared test counts (static count of `test(` declarations; not execution results):

| Backend `src` test file | Declared tests |
|---|---|
| `contracts/contract-drift.test.ts` | 5 |
| `plugins/rate-limit-key.test.ts` | 6 |
| `services/ai/ai.service.test.ts` | 17 |
| `services/ai/anonymizer.test.ts` | 19 |
| `services/ai/fallback.test.ts` | 6 |
| `services/ai/openai.provider.test.ts` | 32 |
| `services/ai/transcribe.provider.test.ts` | 13 |
| `services/case-attachments.service.test.ts` | 6 |
| `utils/errors.test.ts` | 2 |
| `utils/normalize.test.ts` | 5 |
| `utils/password.test.ts` | 3 |
| **Total** | **114 (11 files)** |

| Integration test file (`apps/backend/tests`) | Declared tests |
|---|---|
| `http/ai.test.ts` | 7 |
| `http/assignment.test.ts` | 5 |
| `http/auth.test.ts` | 12 |
| `http/cases.test.ts` | 6 |
| `http/oauth.test.ts` | 41 |
| `http/safety.test.ts` | 7 |
| `http/service-points.test.ts` | 5 |
| `db/integration.test.ts` | 9 |
| **Total** | **92 (8 files; plus `http/helpers.ts`)** |

`tests/http/helpers.ts` sets `DATABASE_URL` from `TEST_DATABASE_URL` (default above), exports `resetDb()` which truncates all 11 tables and inserts `v@test.local` (volunteer), `l@test.local` (team lead), `v2@test.local` (volunteer) with password `pass1234`, plus `call()` invoking `app.handle(new Request(...))` and `login()` extracting the session cookie. OAuth HTTP tests mock provider HTTP or call resolvers directly; no live provider calls.
