# Release proof matrix and launch checklist

Date: 2026-12-04 (local session)
Branch: `feat/voice-map-ux` (uncommitted working changes at time of writing)

This document records what was actually verified and what still requires manual/infra proof. No fake pass claims.

## Automated gates (verified)

| Gate | Command | Result | Notes |
|---|---|---|---|
| Backend typecheck | `cd apps/backend && bun run typecheck` | PASS |  |
| Backend unit/src tests | `cd apps/backend && bun test src` | PASS | 32 pass, 0 fail, 7 files |
| Frontend typecheck | `cd apps/frontend && bun run typecheck` | PASS |  |
| Frontend tests | `cd apps/frontend && bun test` | PASS | 23 pass, 0 fail, 4 files |
| Frontend lint | `cd apps/frontend && bun run lint` | PASS |  |

## Not run / not proven (this session)

| Gate | Status | Why |
|---|---|---|
| DB-backed backend HTTP integration tests | NOT RUN | Local Postgres not running (`ECONNREFUSED 127.0.0.1:5432`) |
| Full compose stack smoke (`podman compose up`, web+api+db) | NOT RUN | Not executed in this session |
| `scripts/smoke.sh` end-to-end smoke | NOT RUN | Requires running compose/db/runtime |
| `scripts/e2e-release.mjs` API flow against running backend | NOT RUN | Requires running backend + seeded demo accounts |
| Real browser voice flow (mic -> analyze -> apply -> save) | NOT RUN | No manual browser run |
| Real remote AI audio analysis | NOT RUN | No live configured AI endpoint exercised |
| Mobile browser map interaction (fly-to/popup/touch) | NOT RUN | No manual browser/mobile run |
| Offline queue replay in browser (create offline, reconnect) | NOT RUN | No manual browser run |
| Backup/restore drill | NOT RUN | Scripts added, not executed against running DB |
| Migration apply on clean/real DB | NOT RUN | Migrations authored, not applied here |

## Functional proof matrix (manual, required before launch)

Mark each as PASS / FAIL / BLOCKED with evidence (screenshot/log/command output).

### Voice intake
- [ ] Record audio in supported browser, see playback + size/type, analyze, review draft, apply, save case (`source=voice`).
- [ ] Upload supported file (wav/mp3/webm/ogg/mp4/m4a) and complete same flow.
- [ ] Oversize/invalid format shows explicit error (no fake success draft).
- [ ] AI unavailable/timeout/rate-limit shows explicit error; manual text entry still works.
- [ ] Microphone denied shows actionable message.

### Case intake + accountability
- [ ] Create case with GPS autofill, contact channel/value/consent, next contact due.
- [ ] Duplicate warning appears for likely duplicate; save-still-possible after confirm.
- [ ] Assigned-to-me / overdue / stale filters work; dashboard handover counts match.
- [ ] Mark contacted clears due and timeline shows event.
- [ ] Timeline shows create/status/assign/note/contact events.

### Safety workflow
- [ ] Volunteer submits safety report (default non-original storage).
- [ ] Lead can triage status (`new/acknowledged/in_progress/needs_follow_up/resolved/safe`), mark safe, mark needs follow-up.
- [ ] Safety events API returns history; UI shows status changes.
- [ ] Unauthorized role access blocked.

### Map operations / offline trust
- [ ] Category filter/search update list and markers; clear filter works.
- [ ] Near me sorts by distance and shows distance; permission denied handled.
- [ ] Directions opens maps destination.
- [ ] With network loss, cached service points still visible with cached/offline banner.
- [ ] Lead manage point: add/edit/deactivate/reactivate with feedback.

### Access/admin/localization
- [ ] Public register cannot escalate role.
- [ ] Lead can change user role; cannot demote self.
- [ ] EN/BN toggle persists and updates shell/nav/settings labels.

### Data/export/backup
- [ ] Cases CSV export downloads filtered data for authorized user.
- [ ] `./scripts/backup-db.sh` creates SQL backup from running DB.
- [ ] Restore drill on scratch DB succeeds (`./scripts/restore-db.sh <file>`), app reads restored data.

## Launch checklist (go/no-go)

### Must be GO before field launch
- [ ] Apply migrations 0000-0009 on target DB (fresh-DB apply verified locally; `drizzle-kit generate` is a no-op against the reconciled schema/snapshot).
- [ ] Run DB-backed integration tests / smoke against real Postgres.
- [ ] Run full compose stack and confirm `/api/health` = ok.
- [ ] Complete manual proof matrix above (voice, map, offline, safety, roles, export).
- [ ] Verify remote AI config and audio analysis with real browser-recorded audio.
- [ ] Verify backup + restore drill on scratch DB.
- [ ] Confirm demo secrets are not used in production (`SESSION_SECRET`, DB password).
- [ ] Confirm role-based access for lead-only routes/actions.

### Known gaps / risks (current)
- No browser/manual E2E evidence in this session.
- No CI E2E browser job; smoke script and API e2e proof script were not run against a live stack in this session.
- Notification support is local groundwork only (permission + local test notification + SW click/push handler); no server push subscription/storage/delivery.
- Offline trust covers service-point data cache, not map tiles.
- Localization is partial (high-value screens + shell/settings/states/badges), not full app translation.
- Safety assignment/checklist/timeline UI is partial (API/schema support exists).

## Evidence commands to rerun

```bash
cd apps/backend && bun run typecheck && bun test src
cd apps/frontend && bun run typecheck && bun test && bun run lint
./scripts/smoke.sh   # requires podman + running/available db service
node scripts/e2e-release.mjs   # requires running backend + seeded demo accounts (BASE_URL override supported)
```
