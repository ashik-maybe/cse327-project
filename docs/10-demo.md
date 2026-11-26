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
5. Voice intake (functional path): on **New case**, record audio (or upload a
   supported audio file: WAV/MP3/WebM/OGG/M4A/MP4), click **Analyze audio**,
   review the AI draft, click **Apply to form**, then save. Confirm the saved
   case shows `Voice intake`.
6. Open **Safety** to submit a report; anonymize the original note to fill the
   description.
7. Open **Map** to show the interactive Leaflet map: filter service points by
   category, confirm result count updates, clear filter, select a list item to
   focus/open its marker, click a marker to highlight the list card, and follow
   the external directions link.
8. Demonstrate the offline queue: go offline (or stop the backend), create a
   case, and show the "Queued" state and pending badge. Reconnect and show the
   case sync once, without duplicates.
9. Sign out and sign in as **Team lead**
   (`lead@campbridge.local` / `lead1234`) to show the role-aware view: the real
   dashboard team queue, case assignment and status change from the case detail
   page, safety report status updates, and service-point management at
   `/map/manage` (edit/deactivate/reactivate with visible feedback).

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

## Voice + Map functional proof (2026-12-04, local code checks)

Verified by code + automated checks (not a browser/manual E2E run):
- Frontend: `bun run typecheck`, `bun test` (23 pass), `bun run lint` — PASS.
- Backend: `bun run typecheck`, `bun test src` (32 pass) — PASS.
- Voice intake: UI supports record/stop/upload/playback/remove/replace, status, explicit analyze, review/apply, and saves `source:"voice"` when voice is applied.
- Audio formats: backend/provider accept wav/mp3/webm/ogg/mp4/m4a; frontend no longer blocks supported browser-recorded formats.
- Map: category filter + result count + clear filter; list/marker selection sync (list focuses/opens marker, marker highlights card); directions links preserved; manage page has per-row toggle pending/error, deactivate confirm, success feedback.

Not yet manually proven in this environment:
- Real browser microphone recording -> analyze -> apply -> save (with remote AI configured).
- Full map interaction in browser/mobile (marker popup/fly-to, keyboard/scroll behavior, tile loading).
- Full compose stack + live remote AI call.

Limits:
- Audio analysis requires configured remote AI (`AUDIO_REQUIRES_AI` otherwise); upload/recording UI is functional but analysis depends on provider.
- Browser MediaRecorder format depends on browser; backend now accepts common formats, but provider/model support is still runtime-dependent.
- Audio is not persisted as a file; only analyzed text/result is used for case draft/save.
- Local DB-backed HTTP integration tests were not run here (Postgres not running).
