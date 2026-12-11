# Implementation Status

All eight milestones are implemented on `shared`.

## Milestones

- M1 Scaffold — Bun workspace, scripts, shared package, container files.
- M2 DB — five tables with constraints, migrations, gated demo seed.
- M3 Auth — register/login/logout/me, Google/Facebook OAuth
  (start/callback, backend-owned), signed expiring cookies with server-side
  revocation, role-aware access.
- M4 Cases — CRUD, notes, assignment, `clientId` idempotency, pagination/filtering.
- M5 Frontend core — auth, dashboard, cases list/detail/new, settings.
- M6 AI — orchestrator, OpenAI-compatible provider and deterministic fallback,
  anonymizer, intake/triage/anonymize/follow-up routes and UI.
- M7 Safety + map — safety reports with lead status updates and original-text
  projection, Leaflet map with filters, marker details, directions,
  and `/map/manage`.
- M8 Offline + polish — per-user Dexie queues with retryable failures, service
  worker with an offline document, replay on reconnect/login, pending and failed
  badges, container images and compose stack.

## Verified

- `bun run verify`: shared/backend/frontend typechecks, backend tests, and
  frontend lint/tests. Frontend tests cover auth guards, shared form schemas and
  offline IDs.
- HTTP integration tests cover case isolation, assignment, safety visibility,
  service-point role checks and the auth lifecycle. DB integration tests cover
  migrations, constraints and defaults.
- `bun run smoke.sh` brings up a throwaway database and checks health, ready,
  login, cases, safety and AI endpoints.
- GitHub Actions runs verify, the frontend build and the integration suite.
- Production startup rejects missing, default or short secrets; demo seeding is
  behind `SEED_DEMO=1`; demo login buttons are hidden unless explicitly enabled.
- Sessions carry an expiry and a version that logout increments; rate limits use
  a shared Postgres counter; unsafe methods reject cross-site `Origin` headers;
  CORS honours `CORS_ORIGIN` with credentials.
- Live API smoke: cases scopes, notes, safety projection, idempotent creates,
  AI endpoints, 404/validation contracts.
- Both container images build; the web image starts and serves `/login` (200).
- Voice + map code pass (2026-12-04): frontend typecheck/tests/lint PASS; backend typecheck/src tests PASS. Voice intake UI wired to real `aiApi.caseIntake` audio path with supported-format handling; map has filter/count/clear + list-marker selection sync + manage feedback hardening. Manual browser/remote-AI proof still pending.
- Release polish groundwork (2026-12-09, local): high-value EN/BN i18n coverage extended (auth/dashboard/cases/safety/offline/states/badges/theme/settings), local notification groundwork added (permission + local test + SW notificationclick/push handler + manifest hook-up, no server push), and dependency-free API e2e proof script added (`node scripts/e2e-release.mjs`; syntax-checked). No live smoke/e2e run in this session.

## Not yet verified

- The browser walkthrough in [`docs/10-demo.md`](10-demo.md) has not been run
  end to end (including the new voice record/analyze/apply/save and map selection flows).
- The full compose stack (db + api + web together) has not been started after
  the container fixes.
- A live remote AI call (Gemini or another OpenAI-compatible endpoint) with a
  real key (required for real audio transcription/intake).
- Google/Facebook/GitHub OAuth end-to-end (real provider console config + browser
  callback) has not been verified in this environment.
- Local DB-backed HTTP integration tests were not run in this environment (Postgres not running).

## Remaining known debt

- Two stale per-app `bun.lock` files are still tracked alongside the workspace
  lock.
- The Next proxy only checks cookie presence; API auth remains the real
  boundary. The edge cannot validate the backend's HMAC session token, so
  the presence check is deliberate and routing-only — every API route still
  validates the session and authorizes independently. The tradeoff is that
  an invalid/stale cookie can trigger a /login <-> /dashboard bounce until
  AuthProvider's session-expired handler clears it via the idempotent
  POST /api/auth/logout (which succeeds even for an invalid session).
- AI output is untrusted content; prompts delimit input but do not defend
  against prompt injection beyond category/urgency allowlists.
- Some route handlers still use `any` for Elysia's derived user because the
  standalone route plugins cannot infer the global derive; request bodies and
  query parameters are typed schemas.
- Map markers use 44px hit areas (Commit 1 a11y), which overlap more in dense
  clusters; accepted tradeoff mitigated by the list + keyboard access in the map
  page. Revisit with clustering (e.g. markercluster) only if real field density
  warrants the dependency.
