# Local demo

Fresh demo path: start PostgreSQL, run migrations, then seed demo data with
`SEED_DEMO=1 bun run db:seed`, and start the backend and frontend as described
in the root [`README.md`](../README.md). The seed is manual and guarded by
`SEED_DEMO=1` (skipped otherwise). `./dev.sh` does the same for a local session.

## Walkthrough

1. Open <http://localhost:3000/login>.
2. Select **Volunteer** (`volunteer@campbridge.local` / `demo1234`).
3. Show the dashboard: summary counts and quick actions.
4. Create a case: use a Bangla sample or pasted text, run AI intake, apply the
   English summary and triage, then save. Open it to show details and notes.
5. Open **Safety** to submit a report; anonymize the original note to fill the
   description.
6. Open **Map** to show the interactive Leaflet map: filter service points
   by category, open a marker's details, and follow the external directions
   link.
7. Demonstrate the offline queue: go offline (or stop the backend), create a
   case, and show the "Queued" state and pending badge. Reconnect and show the
   case sync once, without duplicates.
8. Sign out and sign in as **Team lead**
   (`lead@campbridge.local` / `lead1234`) to show the role-aware view: the real
   dashboard team queue, case assignment and status change from the case detail
   page, safety report status updates, and service-point management at
   `/map/manage`.

The login screen has buttons that fill the seeded demo credentials when the
frontend is built with `NEXT_PUBLIC_DEMO_LOGIN=true` (build-time flag; default
`false`). For local dev, set it in `.env` before starting/building the frontend;
for container builds, pass it as a build arg/env at image build time.

Backend defaults are safe for local demo (`SESSION_TTL_HOURS` defaults to 168,
`TRUST_PROXY` defaults to `false`). In compose, `POSTGRES_PASSWORD` and the API
`DATABASE_URL` default are coupled—change both together if overriding.

## Scope note

The demo covers all eight milestones: the core volunteer and team-lead flows
(M1–M5), the interactive Leaflet map with category filters, marker details,
external directions and lead service-point management (M7), AI intake, triage
and anonymization with a deterministic fallback when no API key is configured
(M6), and the offline case queue with replay on reconnect and login (M8).
