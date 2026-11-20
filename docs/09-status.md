# Implementation Status

All eight milestones are implemented on `shared`.

## Milestones

- M1 Scaffold — Bun workspace, scripts, shared package, container files.
- M2 DB — five tables with constraints, migrations, idempotent demo seed.
- M3 Auth — register/login/logout/me, signed cookies, role-aware access.
- M4 Cases — CRUD, notes, assignment, `clientId` idempotency, pagination/filtering.
- M5 Frontend core — auth, dashboard, cases list/detail/new, settings.
- M6 AI — orchestrator, remote provider and deterministic fallback, anonymizer,
  intake/triage/anonymize/follow-up routes and UI.
- M7 Safety + map — safety reports with lead status updates and original-text
  projection, Leaflet map with filters, marker details, directions,
  and `/map/manage`.
- M8 Offline + polish — Dexie create/update queues, service worker, replay on
  reconnect/login, pending badges, container images and compose stack.

## Verified

- Typecheck/lint/build green for shared, backend, frontend.
- Live API smoke: auth, cases scopes, notes, safety (leads never receive
  originals; volunteers keep their own when `storeOriginal`), idempotent
  create, AI endpoints.
- Seed reruns leave data unchanged.
- Compose validated; build-time `BACKEND_URL` confirmed in
  `.next/routes-manifest.json`.

## Not yet verified

- Container images have not been built or started end to end.
- The browser walkthrough in [`docs/10-demo.md`](10-demo.md) has not been run.
- No automated tests or CI; verification is manual.
