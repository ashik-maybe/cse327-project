# Implementation Status

All eight milestones are implemented on `shared`.

## Milestones

- M1 Scaffold — Bun workspace, scripts, shared package, container files.
- M2 DB — five tables with constraints, migrations, idempotent demo seed.
- M3 Auth — register/login/logout/me, signed cookies, role-aware access.
- M4 Cases — CRUD, notes, assignment, `clientId` idempotency, pagination/filtering.
- M5 Frontend core — auth, dashboard, cases list/detail/new, settings.
- M6 AI — orchestrator, OpenAI-compatible provider and deterministic fallback,
  anonymizer, intake/triage/anonymize/follow-up routes and UI.
- M7 Safety + map — safety reports with lead status updates and original-text
  projection, Leaflet map with filters, marker details, directions,
  and `/map/manage`.
- M8 Offline + polish — per-user Dexie queues, service worker with an offline
  document, replay on reconnect/login, pending and failed badges, container
  images and compose stack.

## Verified

- Typecheck/lint/build green for shared, backend, frontend.
- `bun run verify` now includes 15 backend tests (fallback triage, anonymizer,
  response parsing).
- Live API smoke: auth, cases scopes, notes, safety (leads never receive
  originals; volunteers keep their own when `storeOriginal`), idempotent
  creates, AI endpoints, 404/validation contracts.
- Seed reruns leave data unchanged.
- Compose validated; build-time `BACKEND_URL` confirmed in
  `.next/routes-manifest.json`.
- Both container images build; the web image starts and serves `/login` (200).

## Not yet verified

- The browser walkthrough in [`docs/10-demo.md`](10-demo.md) has not been run
  end to end.
- The full compose stack (db + api + web together) has not been started after
  the container fixes.
- A live remote AI call (Gemini or another OpenAI-compatible endpoint) with a
  real key.

## Remaining known debt

- No CI; verification is the local `bun run verify` plus a manual build.
- Two stale per-app `bun.lock` files are still tracked alongside the workspace
  lock.
- The Next proxy only checks cookie presence; API auth remains the real
  boundary.
- Sessions expire client-side only; there is no server-side revocation list.
- AI output is untrusted content; prompts delimit input but do not defend
  against prompt injection beyond category/urgency allowlists.
